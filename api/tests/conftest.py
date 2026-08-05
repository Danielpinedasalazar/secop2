"""Fixtures.

BigQuery is never contacted. The three startup tables are hand-built frames
that encode the edge cases the live marts actually contain -- a NULL
`valor_anio`, an entity below every sensible threshold, a NULL median, the
unknown supplier member -- so the arithmetic is tested against the shapes that
break it rather than against tidy data.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import pandas as pd
import pytest

from secop_api.store import Store
from secop_api.warehouse import UNKNOWN_PROVEEDOR_SK

# Entities, and what each one exists to test.
E_GRANDE = "a" * 32  # normal entity, two years, both modalities
E_PEQUENA = "b" * 32  # 3 contracts, all direct -- must not top a ranking
E_SIN_VALOR = "c" * 32  # contracts exist, no value ever reported
E_UN_FINALIZADO = "d" * 32  # Q4: n=1, median 1.00
E_SIN_PAGO = "e" * 32  # Q4: no payment reported at all -> NULL median


def _fila(entidad_sk, anio, grupo, contratos, valor, nov_dic=0, valor_nd=None,
          sin_valor=0):
    return {
        "entidad_sk": entidad_sk,
        "anio": anio,
        "modalidad_grupo": grupo,
        "contratos": contratos,
        "valor_total": valor,
        "contratos_sin_valor": sin_valor,
        "contratos_nov_dic": nov_dic,
        "valor_nov_dic": valor_nd,
        "proveedores": 1,
    }


@pytest.fixture
def agg_modalidad() -> pd.DataFrame:
    filas = [
        # E_GRANDE, 2023: everything direct. Yearly rate 1.00.
        _fila(E_GRANDE, 2023, "Directa", 1, 1_000.0, nov_dic=1, valor_nd=1_000.0),
        # E_GRANDE, 2024: nothing direct. Yearly rate 0.00.
        # Pooled across both years the true rate is 1/100 = 0.01, NOT the mean
        # of 1.00 and 0.00. This pair is the ratio-non-additivity test.
        _fila(E_GRANDE, 2024, "Competitiva abierta", 99, 99_000.0, nov_dic=9,
              valor_nd=50_000.0),
        # E_PEQUENA: 3 contracts, all direct, 100%.
        _fila(E_PEQUENA, 2024, "Directa", 3, 300.0, nov_dic=3, valor_nd=300.0),
        # E_SIN_VALOR: contracts exist; not one reported a value. Every value
        # column is NaN and must stay NaN -- pandas sums an all-NaN group to
        # 0.0 by default, which would read as "spent nothing".
        _fila(E_SIN_VALOR, 2024, "Directa", 60, None, nov_dic=10,
              valor_nd=None, sin_valor=60),
        _fila(E_SIN_VALOR, 2024, "Mínima cuantía", 40, None, nov_dic=5,
              valor_nd=None, sin_valor=40),
    ]
    df = pd.DataFrame(filas)
    # contratos_anio / valor_anio as the mart builds them: a window sum
    # repeated on every modality row of the entity-year.
    grp = df.groupby(["entidad_sk", "anio"])
    df["contratos_anio"] = grp["contratos"].transform("sum")
    df["valor_anio"] = grp["valor_total"].transform(lambda s: s.sum(min_count=1))
    return df


@pytest.fixture
def dim_entidad() -> pd.DataFrame:
    return pd.DataFrame(
        [
            {"entidad_sk": sk, "nit_entidad": f"9{i:08d}",
             "nombre_entidad_display": name, "departamento": depto,
             "ciudad": "X", "sector": "Salud", "orden": "Nacional",
             "rama": "Ejecutiva", "unidades_por_nit": 1, "contratos": 1}
            for i, (sk, name, depto) in enumerate(
                [
                    (E_GRANDE, "Entidad Grande", "Bogotá"),
                    (E_PEQUENA, "Entidad Pequeña", "Bogotá"),
                    (E_SIN_VALOR, "Entidad Sin Valor", "Antioquia"),
                    (E_UN_FINALIZADO, "Entidad Un Finalizado", "Bogotá"),
                    (E_SIN_PAGO, "Entidad Sin Pago", "Bogotá"),
                ]
            )
        ]
    )


@pytest.fixture
def agg_ejecucion() -> pd.DataFrame:
    return pd.DataFrame(
        [
            {"entidad_sk": E_GRANDE, "contratos_finalizados": 100,
             "contratos_con_pago": 80, "ejecucion_mediana": 0.75},
            # n=1, paid in full. Tops any unguarded median ranking.
            {"entidad_sk": E_UN_FINALIZADO, "contratos_finalizados": 1,
             "contratos_con_pago": 1, "ejecucion_mediana": 1.0},
            # Finished contracts exist; none records a payment. NULL median is
            # the finding, not a defect -- it must survive to the response.
            {"entidad_sk": E_SIN_PAGO, "contratos_finalizados": 50,
             "contratos_con_pago": 0, "ejecucion_mediana": None},
        ]
    )


@pytest.fixture
def store(dim_entidad, agg_modalidad, agg_ejecucion) -> Store:
    return Store.from_frames(
        {
            "dim_entidad": dim_entidad,
            "agg_entidad_modalidad": agg_modalidad,
            "agg_entidad_ejecucion": agg_ejecucion,
        }
    )


# --- Q2: a fake warehouse ---------------------------------------------------
@pytest.fixture
def proveedores_df() -> pd.DataFrame:
    """One entity-year: two real suppliers and the unknown member.

    Totals are the window columns the live query produces, computed over ALL
    three rows -- including the unknown member, which is the point.
    """
    filas = [
        {"proveedor_sk": "1" * 32, "proveedor_display": "PROVEEDOR UNO",
         "documento_proveedor": "900000001", "contratos": 10,
         "valor_total": 600.0, "contratos_sin_valor": 0},
        {"proveedor_sk": "2" * 32, "proveedor_display": "PROVEEDOR DOS",
         "documento_proveedor": "900000002", "contratos": 5,
         "valor_total": 300.0, "contratos_sin_valor": 1},
        {"proveedor_sk": UNKNOWN_PROVEEDOR_SK,
         "proveedor_display": "Unknown Supplier", "documento_proveedor": None,
         "contratos": 4, "valor_total": 100.0, "contratos_sin_valor": 2},
    ]
    df = pd.DataFrame(filas)
    df["valor_entidad"] = df["valor_total"].sum()
    df["contratos_entidad"] = df["contratos"].sum()
    df["contratos_sin_valor_entidad"] = df["contratos_sin_valor"].sum()
    df["proveedores_entidad"] = len(df)
    return df


@dataclass
class FakeJob:
    df: pd.DataFrame
    total_bytes_processed: int = 12_345
    total_bytes_billed: int = 12_345
    cache_hit: bool = False

    def to_dataframe(self, **kwargs):
        return self.df


@dataclass
class FakeClient:
    """Records what was asked of BigQuery so the tests can assert on the SQL
    and the job config without a network call."""

    df: pd.DataFrame
    calls: list = field(default_factory=list)

    def query(self, sql, job_config=None):
        self.calls.append((sql, job_config))
        return FakeJob(self.df)


@pytest.fixture
def warehouse(proveedores_df, monkeypatch):
    from secop_api import warehouse as wh

    client = FakeClient(proveedores_df)
    monkeypatch.setattr(wh.bigquery, "Client", lambda **kwargs: client)
    w = wh.Warehouse()
    w.calls = client.calls
    return w
