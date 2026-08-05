"""The only module in this package that imports BigQuery.

Everything downstream takes plain DataFrames, which is what lets the ratio
maths and the response rules be tested without a network call or a mocking
framework reaching into route handlers.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass

import pandas as pd
from google.cloud import bigquery

from secop_api.config import Settings, get_settings

log = logging.getLogger(__name__)

UNKNOWN_PROVEEDOR_SK = "cfede631d77795605037010264097e97"
"""md5('UNKNOWN_SUPPLIER'), the fixed unknown member of dim_proveedor.

Not derivable at query time from a NULL check: the proveedor_sk macro
COALESCEs nulled placeholder IDs onto this constant, so fct_contratos.
proveedor_sk is never null and never orphaned. Covers 15,487 contracts as of
2026-08-05 and drifts daily -- never assert on that number.
"""

# Money is NUMERIC in the marts, deliberately: stg_contratos casts it that way
# so that summing over 5.4M rows does not accumulate binary-float error. Those
# exact sums have already happened in BigQuery. What crosses this boundary is
# entity-level subtotals, and db-dtypes would hand them over as decimal.Decimal
# objects in an object-dtype column -- slow and awkward for groupby arithmetic.
#
# So: cast to FLOAT64 here, at the seam, visibly. float64 is exact for integers
# up to 2^53 (~9.0e15) and the largest single entity-year value is ~1.5e12, so
# every published per-entity figure is exact to the peso. Only the national
# aggregate (~1.8e15) approaches the boundary, and there we publish a ratio,
# where the ~1e-12 relative error is twelve orders of magnitude below the
# reporting precision.
_DIM_ENTIDAD = """
select
    entidad_sk,
    nit_entidad,
    nombre_entidad_display,
    departamento,
    ciudad,
    sector,
    orden,
    rama,
    unidades_por_nit,
    contratos
from `{marts}.dim_entidad`
"""

_AGG_MODALIDAD = """
select
    entidad_sk,
    anio,
    modalidad_grupo,
    contratos,
    cast(valor_total    as float64) as valor_total,
    contratos_sin_valor,
    contratos_nov_dic,
    cast(valor_nov_dic  as float64) as valor_nov_dic,
    proveedores,
    contratos_anio,
    cast(valor_anio     as float64) as valor_anio
from `{marts}.agg_entidad_modalidad`
"""

_AGG_EJECUCION = """
select
    entidad_sk,
    contratos_finalizados,
    contratos_con_pago,
    cast(ejecucion_mediana as float64) as ejecucion_mediana
from `{marts}.agg_entidad_ejecucion`
"""

# Q2. The only query that touches the fact table.
#
# entidad_sk is filtered for correctness, not for cost: measured 2026-08-05,
# clustering on this table prunes zero bytes (78.4 MiB with the filter against
# 52.5 MiB without it, on identical columns -- the filter ADDS the cost of
# reading the 32-char hash column). Monthly partitions here are 12-34 MiB,
# below the block granularity at which cluster pruning can skip anything.
#
# The date bound is the lever that actually works: 449 MiB unbounded against
# 163 MiB for one year. `anio` is required by the API for a grain reason, but
# this is why the cost ceiling can be set tight enough to catch its absence.
#
# The unknown member is NOT excluded here. It is a real subtotal of the
# entity's spending and belongs in the denominator; dropping it from the SQL
# would inflate every real supplier's share. It is filtered out of the ranked
# list and disclosed separately, in store.py.
_TOP_PROVEEDORES = """
with contratos as (

    select
        proveedor_sk,
        valor_del_contrato

    from `{marts}.fct_contratos`
    where entidad_sk = @entidad_sk
      and fecha_de_firma >= @desde
      and fecha_de_firma <  @hasta

),

por_proveedor as (

    select
        proveedor_sk,
        count(*)                                as contratos,
        cast(sum(valor_del_contrato) as float64) as valor_total,
        countif(valor_del_contrato is null)     as contratos_sin_valor

    from contratos
    group by 1

),

con_totales as (

    -- Entity totals computed in the same pass, at no extra scan: the rows are
    -- already in memory here. Taking them from the in-memory aggregate instead
    -- would put two sources behind one response.
    select
        *,
        sum(valor_total)         over () as valor_entidad,
        sum(contratos)           over () as contratos_entidad,
        sum(contratos_sin_valor) over () as contratos_sin_valor_entidad,
        count(*)                 over () as proveedores_entidad

    from por_proveedor

)

select
    t.proveedor_sk,
    p.proveedor_display,
    p.documento_proveedor,
    t.contratos,
    t.valor_total,
    t.contratos_sin_valor,
    t.valor_entidad,
    t.contratos_entidad,
    t.contratos_sin_valor_entidad,
    t.proveedores_entidad
from con_totales t
left join `{marts}.dim_proveedor` p using (proveedor_sk)
order by t.valor_total desc nulls last
"""


@dataclass(frozen=True)
class QueryCost:
    """What a live query actually cost. Recorded, not assumed."""

    bytes_processed: int
    bytes_billed: int
    cache_hit: bool

    @property
    def mib_billed(self) -> float:
        return round(self.bytes_billed / 1_048_576, 1)


class Warehouse:
    def __init__(self, settings: Settings | None = None) -> None:
        self.s = settings or get_settings()
        # No credentials= argument. On Cloud Run this resolves to the attached
        # sa-secop-dashboard via the metadata server; on a developer machine the
        # identical call resolves to local ADC. Adding a RUNNING_IN_CLOUD branch
        # would create two code paths where one works.
        self._client = bigquery.Client(project=self.s.gcp_project_id)

    # --- startup -------------------------------------------------------------

    def load_startup_tables(self) -> dict[str, pd.DataFrame]:
        """The three small marts, read once per container.

        ~64k rows total. The marts change once a day, so a per-request round
        trip would buy nothing and cost 1-2s of latency. Cloud Run scales to
        zero, so each cold start reloads naturally -- the container's lifetime
        IS the cache lifetime, and staleness is bounded by one dbt build.
        """
        return {
            "dim_entidad": self._read(_DIM_ENTIDAD),
            "agg_entidad_modalidad": self._read(_AGG_MODALIDAD),
            "agg_entidad_ejecucion": self._read(_AGG_EJECUCION),
        }

    def _read(self, template: str) -> pd.DataFrame:
        sql = template.format(marts=self.s.marts)
        job = self._client.query(
            sql,
            job_config=bigquery.QueryJobConfig(
                maximum_bytes_billed=self.s.max_bytes_billed
            ),
        )
        # create_bqstorage_client=False is required, not a tuning knob: the
        # Storage Read API needs bigquery.readsessions.create, which
        # sa-secop-dashboard does not hold (dataViewer + jobUser only). Left to
        # default, this warns and falls back -- or fails outright, with an error
        # that reads like a dataset permissions problem.
        return job.to_dataframe(create_bqstorage_client=False)

    # --- live ----------------------------------------------------------------

    def top_proveedores(
        self, entidad_sk: str, anio: int
    ) -> tuple[pd.DataFrame, QueryCost]:
        """Supplier subtotals for one entity in one year, with entity totals.

        Returns every supplier, not the top N: the ranking, the unknown-member
        split and the concentration shares are decided in store.py, where they
        can be tested without BigQuery.
        """
        sql = _TOP_PROVEEDORES.format(marts=self.s.marts)
        job_config = bigquery.QueryJobConfig(
            maximum_bytes_billed=self.s.max_bytes_billed,
            query_parameters=[
                bigquery.ScalarQueryParameter("entidad_sk", "STRING", entidad_sk),
                bigquery.ScalarQueryParameter("desde", "DATE", f"{anio}-01-01"),
                bigquery.ScalarQueryParameter("hasta", "DATE", f"{anio + 1}-01-01"),
            ],
        )
        job = self._client.query(sql, job_config=job_config)
        df = job.to_dataframe(create_bqstorage_client=False)

        cost = QueryCost(
            bytes_processed=job.total_bytes_processed or 0,
            bytes_billed=job.total_bytes_billed or 0,
            cache_hit=bool(job.cache_hit),
        )
        log.info(
            "q2 entidad=%s anio=%d proveedores=%d billed=%.1f MiB cache_hit=%s",
            entidad_sk,
            anio,
            len(df),
            cost.mib_billed,
            cost.cache_hit,
        )
        return df, cost
