"""In-memory marts and the arithmetic over them.

Every function here is pure: DataFrames in, DataFrames or plain numbers out.
No FastAPI, no BigQuery. That is what makes the two rules the project actually
cares about -- ratios computed at the moment of aggregation, and Q4's median
never published without its denominators -- testable as arithmetic rather than
as HTTP.

THE RULE ABOUT DENOMINATORS
---------------------------
`contratos_anio` and `valor_anio` in agg_entidad_modalidad are window-produced:
`sum(...) over (partition by entidad_sk, anio)`. The same total is repeated on
every modality row of that entity-year. Summing them across the raw table
double-counts, so:

    entity-level denominators are ALWAYS re-derived by summing the additive
    base measures (`contratos`, `valor_total`, `contratos_nov_dic`, ...).
    The window columns are read only through totales_por_entidad_anio(),
    which first collapses the frame to one row per entity-year.

test_store.py asserts the two agree. That test is what catches the mart
changing underneath this file.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone

import pandas as pd

from secop_api.warehouse import UNKNOWN_PROVEEDOR_SK

DIRECTA = "Directa"


def registros(df: pd.DataFrame) -> list[dict]:
    """DataFrame -> rows, with NaN turned into None.

    Not cosmetic. NaN is a float, so Pydantic accepts it into a `float | None`
    field and json.dumps emits a bare `NaN` token, which is not valid JSON --
    every strict parser downstream rejects the whole response. Every null in
    this API means "not reported", and it has to survive as null.
    """
    return df.astype(object).where(pd.notna(df), None).to_dict("records")

# Additive measures. Safe to sum across any grouping of agg_entidad_modalidad.
_COUNT_COLS = ["contratos", "contratos_sin_valor", "contratos_nov_dic"]
_VALUE_COLS = ["valor_total", "valor_nov_dic"]


# --------------------------------------------------------------------------
# ratios
# --------------------------------------------------------------------------
def ratio(numerador: float | None, denominador: float | None) -> float | None:
    """A share, or None where one is not defined.

    None is not 0.0 and the distinction is the point. A missing denominator
    means "we cannot say"; returning 0.0 would publish a confident wrong
    answer -- the same failure the marts avoid by storing no rates at all.
    """
    if denominador is None or pd.isna(denominador) or denominador == 0:
        return None
    if numerador is None or pd.isna(numerador):
        return None
    return float(numerador) / float(denominador)


def _serie_ratio(
    numerador: pd.Series, denominador: pd.Series
) -> pd.Series:
    """Vectorised `ratio`. NaN propagates; it is converted to None at the
    Pydantic boundary, never filled."""
    den = denominador.where((denominador != 0) & denominador.notna())
    return numerador.astype("float64") / den.astype("float64")


def _valor_ausente_o_cero(valor: pd.Series, contratos: pd.Series) -> pd.Series:
    """Disambiguate a NaN money column.

    `sum(valor)` is NaN for a group either because there were no contracts at
    all, or because contracts existed and none of them reported a value. The
    first is a genuine zero. The second is unreported, and must stay NaN so it
    surfaces as null rather than as a confident 0.
    """
    return valor.mask(valor.isna() & (contratos == 0), 0.0)


# --------------------------------------------------------------------------
# the named helper the denominator rule depends on
# --------------------------------------------------------------------------
def totales_por_entidad_anio(agg: pd.DataFrame) -> pd.DataFrame:
    """Collapse agg_entidad_modalidad to one row per (entidad_sk, anio),
    carrying the window-produced entity-year totals.

    The only sanctioned reader of `contratos_anio` / `valor_anio`.

    Measured on the live mart, 2026-08-05: 55,150 rows collapse to 23,288
    entity-years -- 2.368 modality rows each. Summing the window columns
    without this step inflates the national total by 3.586x on value and
    3.925x on count, both far above 2.368, because the naive sum weights each
    entity-year by its modality count and entity-years using more modalities
    are the larger ones. The bias is size-correlated: it over-weights exactly
    the entities that dominate the total.

    drop_duplicates rather than groupby().first() because both columns are
    constant within the key by construction -- 0 violations live. Same
    discipline as the ANY_VALUE() note in dim_entidad: safe because verified,
    and test_valor_anio_constante_por_entidad_anio keeps it verified.
    """
    return (
        agg[["entidad_sk", "anio", "contratos_anio", "valor_anio"]]
        .drop_duplicates(subset=["entidad_sk", "anio"])
        .reset_index(drop=True)
    )


# --------------------------------------------------------------------------
# store
# --------------------------------------------------------------------------
@dataclass(frozen=True)
class Store:
    dim_entidad: pd.DataFrame
    agg_modalidad: pd.DataFrame
    agg_ejecucion: pd.DataFrame
    entidad_anio: pd.DataFrame
    loaded_at: datetime

    @classmethod
    def from_frames(cls, frames: dict[str, pd.DataFrame]) -> "Store":
        agg = frames["agg_entidad_modalidad"]
        return cls(
            dim_entidad=frames["dim_entidad"],
            agg_modalidad=agg,
            agg_ejecucion=frames["agg_entidad_ejecucion"],
            # Precomputed once: Q3 needs it on every request and it is a
            # 23k-row deduplication, not something to redo per call.
            entidad_anio=totales_por_entidad_anio(agg),
            loaded_at=datetime.now(timezone.utc),
        )

    @property
    def row_counts(self) -> dict[str, int]:
        """Computed, never literal. These drift daily -- the DAG runs at 11:00
        UTC and the marts are a full rebuild."""
        return {
            "dim_entidad": len(self.dim_entidad),
            "agg_entidad_modalidad": len(self.agg_modalidad),
            "agg_entidad_ejecucion": len(self.agg_ejecucion),
        }

    def _con_entidad(self, df: pd.DataFrame) -> pd.DataFrame:
        cols = [
            "entidad_sk",
            "nit_entidad",
            "nombre_entidad_display",
            "departamento",
            "orden",
            "sector",
        ]
        return df.merge(self.dim_entidad[cols], on="entidad_sk", how="left")


# --------------------------------------------------------------------------
# Q1 -- direct contracting
# --------------------------------------------------------------------------
def contratacion_directa(
    store: Store,
    *,
    anio: int | None,
    min_contratos: int,
    departamento: str | None,
    orden: str | None,
    order_by: str,
    limit: int,
) -> tuple[pd.DataFrame, dict]:
    """Direct-contracting rate by entity, by count and by value.

    `anio` is optional here and required on Q3, and the asymmetry is
    deliberate: this ratio draws numerator and denominator from the same rows,
    so a partial year does not bias it. Q3's numerator is structurally zero for
    a year that has not reached November.
    """
    base = store.agg_modalidad
    if anio is not None:
        base = base[base["anio"] == anio]

    totales = base.groupby("entidad_sk", as_index=False).agg(
        contratos_total=("contratos", "sum"),
        # min_count=1: an all-NaN group must stay NaN. pandas sums it to 0.0 by
        # default, which would silently convert "nothing reported" into "zero
        # spent" -- the exact distinction contratos_sin_valor exists to keep.
        valor_total=("valor_total", lambda s: s.sum(min_count=1)),
        contratos_sin_valor=("contratos_sin_valor", "sum"),
    )

    directa = (
        base[base["modalidad_grupo"] == DIRECTA]
        .groupby("entidad_sk", as_index=False)
        .agg(
            contratos_directa=("contratos", "sum"),
            valor_directa=("valor_total", lambda s: s.sum(min_count=1)),
        )
    )

    df = totales.merge(directa, on="entidad_sk", how="left")
    # An entity with no direct contracting at all is a 0, not a gap: it appears
    # in the mart, it simply has no 'Directa' row.
    df["contratos_directa"] = df["contratos_directa"].fillna(0).astype("int64")
    df["valor_directa"] = _valor_ausente_o_cero(
        df["valor_directa"], df["contratos_directa"]
    )

    evaluadas = len(df)
    df = df[df["contratos_total"] >= min_contratos]
    excluidas = evaluadas - len(df)

    df["tasa_contratos"] = _serie_ratio(df["contratos_directa"], df["contratos_total"])
    df["tasa_valor"] = _serie_ratio(df["valor_directa"], df["valor_total"])

    df = store._con_entidad(df)
    if departamento is not None:
        df = df[df["departamento"] == departamento]
    if orden is not None:
        df = df[df["orden"] == orden]

    df = df.sort_values(order_by, ascending=False, na_position="last").head(limit)

    scope = {
        "anio": anio,
        "min_contratos": min_contratos,
        "entidades_evaluadas": evaluadas,
        "entidades_excluidas_por_umbral": excluidas,
        "order_by": order_by,
    }
    return df.reset_index(drop=True), scope


# --------------------------------------------------------------------------
# Q3 -- end-of-year concentration
# --------------------------------------------------------------------------
def share_nacional_nov_dic(store: Store, anio: int) -> dict:
    """The observed national Nov-Dec share for one year.

    Observed, not expected. Two months is 16.7% of the year by time, but
    procurement is not uniform across months, so time-share is not a null
    hypothesis either -- nationally Nov-Dec runs BELOW 16.7% by contract count
    in every mature year, while running at 26-32% by value. The rush is in
    contract size, not contract count, which is why both shares are published
    and never one against the other.

    Scoped to the requested year, never pooled across years. Pooling drags in
    the current year, whose Nov-Dec numerator is structurally zero against a
    full year-to-date denominator: on 2026-08-05 that alone pulled the pooled
    figure to 0.111 against 0.117 for 2024.
    """
    filas = store.agg_modalidad[store.agg_modalidad["anio"] == anio]
    entidad_anio = store.entidad_anio[store.entidad_anio["anio"] == anio]

    contratos_nov_dic = int(filas["contratos_nov_dic"].sum())
    valor_nov_dic = filas["valor_nov_dic"].sum(min_count=1)

    # Deduped before summing -- see totales_por_entidad_anio.
    contratos_anio = int(entidad_anio["contratos_anio"].sum())
    valor_anio = entidad_anio["valor_anio"].sum(min_count=1)

    return {
        "anio": anio,
        "share_nacional_contratos": ratio(contratos_nov_dic, contratos_anio),
        "share_nacional_valor": ratio(valor_nov_dic, valor_anio),
        "contratos_nacional": contratos_anio,
        "contratos_nov_dic_nacional": contratos_nov_dic,
        # Derived, not a current-year check against the clock: a year with no
        # Nov-Dec contracts anywhere in the country has not reached November
        # (or has not loaded yet). Either way its shares are not comparable.
        "anio_incompleto": contratos_nov_dic == 0,
    }


def cierre_anual(
    store: Store,
    *,
    anio: int,
    min_contratos: int,
    departamento: str | None,
    orden: str | None,
    order_by: str,
    limit: int,
) -> tuple[pd.DataFrame, dict]:
    """Nov-Dec share of the year, by entity, by count and by value."""
    base = store.agg_modalidad[store.agg_modalidad["anio"] == anio]

    df = base.groupby("entidad_sk", as_index=False).agg(
        contratos_anio=("contratos", "sum"),
        valor_anio=("valor_total", lambda s: s.sum(min_count=1)),
        contratos_nov_dic=("contratos_nov_dic", "sum"),
        valor_nov_dic=("valor_nov_dic", lambda s: s.sum(min_count=1)),
        contratos_sin_valor=("contratos_sin_valor", "sum"),
    )
    df["valor_nov_dic"] = _valor_ausente_o_cero(
        df["valor_nov_dic"], df["contratos_nov_dic"]
    )

    evaluadas = len(df)
    df = df[df["contratos_anio"] >= min_contratos]
    excluidas = evaluadas - len(df)

    df["share_contratos"] = _serie_ratio(df["contratos_nov_dic"], df["contratos_anio"])
    df["share_valor"] = _serie_ratio(df["valor_nov_dic"], df["valor_anio"])

    df = store._con_entidad(df)
    if departamento is not None:
        df = df[df["departamento"] == departamento]
    if orden is not None:
        df = df[df["orden"] == orden]

    df = df.sort_values(order_by, ascending=False, na_position="last").head(limit)

    scope = {
        "min_contratos": min_contratos,
        "entidades_evaluadas": evaluadas,
        "entidades_excluidas_por_umbral": excluidas,
        "order_by": order_by,
        **share_nacional_nov_dic(store, anio),
    }
    return df.reset_index(drop=True), scope


# --------------------------------------------------------------------------
# Q4 -- reporting coverage and execution
# --------------------------------------------------------------------------
def ejecucion(
    store: Store,
    *,
    min_finalizados: int,
    departamento: str | None,
    orden: str | None,
    order_by: str,
    limit: int,
) -> tuple[pd.DataFrame, dict]:
    """Reporting coverage and median execution rate, published together.

    The median is never the whole answer. Entities that never report
    `valor_pagado` are indistinguishable from entities that never executed, so
    the coverage and the denominator travel with the rate -- enforced
    structurally by the response model, not by convention here.

    `min_finalizados` matters as much as Q1's threshold and the brief only
    asked for it on Q1: live, min(contratos_finalizados) is 1, and a single
    contract paid in full is a median of 1.00 at the top of the ranking.
    """
    df = store.agg_ejecucion.copy()

    evaluadas = len(df)
    df = df[df["contratos_finalizados"] >= min_finalizados]
    excluidas = evaluadas - len(df)

    df["cobertura_reporte"] = _serie_ratio(
        df["contratos_con_pago"], df["contratos_finalizados"]
    )

    df = store._con_entidad(df)
    if departamento is not None:
        df = df[df["departamento"] == departamento]
    if orden is not None:
        df = df[df["orden"] == orden]

    # na_position="last" is load-bearing. 824 of 3,497 entities live have a
    # NULL median because no finished contract records any payment. That is a
    # finding, not a defect -- they stay in the response and sort to the
    # bottom. Dropping them would hide the answer to the question being asked.
    df = df.sort_values(order_by, ascending=False, na_position="last").head(limit)

    universo = len(store.dim_entidad)
    en_mart = len(store.agg_ejecucion)
    return df.reset_index(drop=True), {
        "definicion": (
            "Contratos finalizados (estado_contrato en la var dbt "
            "estados_finalizados), firmados desde 2022-01-01, excluyendo "
            "tipo_de_contrato = 'Comodato' y valor_del_contrato = 0. Estas "
            "cifras no describen la totalidad de los contratos."
        ),
        "entidades_en_alcance": en_mart,
        "entidades_en_dim": universo,
        "cobertura_del_universo": ratio(en_mart, universo),
        "min_contratos_finalizados": min_finalizados,
        "entidades_evaluadas": evaluadas,
        "entidades_excluidas_por_umbral": excluidas,
        "entidades_sin_pago_reportado": int(
            (store.agg_ejecucion["ejecucion_mediana"].isna()).sum()
        ),
        "order_by": order_by,
    }


# --------------------------------------------------------------------------
# Q2 -- supplier concentration (post-processing of the live query)
# --------------------------------------------------------------------------
def resumen_proveedores(
    df: pd.DataFrame, *, top: int, incluir_desconocido: bool
) -> tuple[pd.DataFrame, dict, dict]:
    """Rank suppliers, split out the unknown member, compute concentration.

    The unknown member stays in EVERY denominator. It is a real subtotal of the
    entity's spending -- 15,487 contracts nationally, and it ranked 8th by
    value with a 2.2% share in the 2024 drill-down for the largest entity.
    Removing it from the denominator would inflate every real supplier's share;
    removing it silently would report a placeholder as a concentrated supplier.
    So: excluded from the ranked list by default, always disclosed in scope.

    Concentration without size is meaningless. `contratos` and
    `proveedores_distintos` travel with the shares so that 100% across one
    supplier and two contracts reads as the noise it is.
    """
    if df.empty:
        vacio = {
            "contratos": 0,
            "valor_total": None,
            "contratos_sin_valor": 0,
            "proveedores_distintos": 0,
        }
        return df, vacio, {
            "share_top1": None,
            "share_top5": None,
            "proveedor_desconocido_incluido": incluir_desconocido,
            "contratos_desconocido": 0,
            "valor_desconocido": None,
        }

    # Entity totals come from the window columns of the live query, which are
    # computed over the full supplier set before any filtering here.
    fila = df.iloc[0]
    valor_entidad = fila["valor_entidad"]
    totales = {
        "contratos": int(fila["contratos_entidad"]),
        "valor_total": None if pd.isna(valor_entidad) else float(valor_entidad),
        "contratos_sin_valor": int(fila["contratos_sin_valor_entidad"]),
        "proveedores_distintos": int(fila["proveedores_entidad"]),
    }

    es_desconocido = df["proveedor_sk"] == UNKNOWN_PROVEEDOR_SK
    desconocido = df[es_desconocido]
    contratos_desc = int(desconocido["contratos"].sum())
    valor_desc = desconocido["valor_total"].sum(min_count=1)

    ranked = df if incluir_desconocido else df[~es_desconocido]
    ranked = ranked.copy()
    # Denominator is the entity total, including the unknown member either way.
    ranked["share_valor"] = _serie_ratio(
        ranked["valor_total"], pd.Series(valor_entidad, index=ranked.index)
    )
    ranked = ranked.sort_values("valor_total", ascending=False, na_position="last")

    shares = ranked["share_valor"].dropna()
    concentracion = {
        "share_top1": float(shares.iloc[0]) if len(shares) else None,
        "share_top5": float(shares.head(5).sum()) if len(shares) else None,
        "proveedor_desconocido_incluido": incluir_desconocido,
        "contratos_desconocido": contratos_desc,
        "valor_desconocido": None if pd.isna(valor_desc) else float(valor_desc),
    }
    return ranked.head(top).reset_index(drop=True), totales, concentracion
