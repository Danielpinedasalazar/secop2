"""The ratio rule: no rate is stored, every rate is computed at the moment of
aggregation, over the right group."""
from __future__ import annotations

import math

import pandas as pd
import pytest

from secop_api import store as maths
from secop_api.store import ratio, totales_por_entidad_anio
from tests.conftest import E_GRANDE, E_PEQUENA, E_SIN_VALOR


# --- ratio() ---------------------------------------------------------------
def test_ratio_denominador_cero_es_none_no_cero():
    # 0.0 would be a confident wrong answer. None says "cannot say".
    assert ratio(5, 0) is None


def test_ratio_denominador_nulo_es_none():
    assert ratio(5, None) is None
    assert ratio(5, float("nan")) is None


def test_ratio_numerador_nulo_es_none():
    assert ratio(None, 10) is None
    assert ratio(float("nan"), 10) is None


def test_ratio_normal():
    assert ratio(1, 4) == 0.25


# --- the non-additivity of rates -------------------------------------------
def test_tasa_plurianual_no_es_el_promedio_de_las_tasas_anuales(store):
    """The single most important test in this file.

    E_GRANDE is 1/1 direct in 2023 and 0/99 in 2024. Averaging the two yearly
    rates gives 0.50. The correct pooled rate is 1/100 = 0.01. A 50x error,
    and it is the error you get by storing rates and averaging them later --
    which is exactly why the marts store none.
    """
    df, _ = maths.contratacion_directa(
        store, anio=None, min_contratos=1, departamento=None, orden=None,
        order_by="tasa_contratos", limit=10,
    )
    fila = df[df["entidad_sk"] == E_GRANDE].iloc[0]

    assert fila["contratos_directa"] == 1
    assert fila["contratos_total"] == 100
    assert fila["tasa_contratos"] == pytest.approx(0.01)
    assert fila["tasa_contratos"] != pytest.approx(0.50)


def test_tasa_por_conteo_y_por_valor_se_calculan_por_separado(store):
    """Both, and independently. E_GRANDE pooled is 1/100 by count and
    1000/100000 by value -- 0.01 both ways here only by construction, so the
    2023 slice is the one that separates them."""
    df, _ = maths.contratacion_directa(
        store, anio=2023, min_contratos=1, departamento=None, orden=None,
        order_by="tasa_contratos", limit=10,
    )
    fila = df[df["entidad_sk"] == E_GRANDE].iloc[0]
    assert fila["tasa_contratos"] == pytest.approx(1.0)
    assert fila["tasa_valor"] == pytest.approx(1.0)
    assert fila["valor_directa"] == 1_000.0


# --- the unreported-value rule ---------------------------------------------
def test_valor_no_reportado_no_se_convierte_en_cero(store):
    """E_SIN_VALOR has 100 contracts and not one reported value.

    pandas sums an all-NaN group to 0.0 by default. Left alone that turns
    "did not report" into "spent nothing", which is the precise distinction
    contratos_sin_valor exists to preserve.
    """
    df, _ = maths.contratacion_directa(
        store, anio=2024, min_contratos=1, departamento=None, orden=None,
        order_by="tasa_contratos", limit=10,
    )
    fila = df[df["entidad_sk"] == E_SIN_VALOR].iloc[0]

    assert fila["contratos_total"] == 100
    assert pd.isna(fila["valor_total"])
    assert fila["tasa_valor"] is None or math.isnan(fila["tasa_valor"])
    # And the count of unreported contracts is published alongside.
    assert fila["contratos_sin_valor"] == 100


def test_contratos_sin_valor_acompana_todo_valor_total(store):
    df, _ = maths.contratacion_directa(
        store, anio=None, min_contratos=1, departamento=None, orden=None,
        order_by="tasa_valor", limit=10,
    )
    assert "contratos_sin_valor" in df.columns
    assert df["contratos_sin_valor"].notna().all()


# --- the minimum denominator -----------------------------------------------
def test_umbral_excluye_la_entidad_de_tres_contratos(store):
    """E_PEQUENA is 3 contracts, all direct: a 100% rate that means nothing."""
    sin_umbral, _ = maths.contratacion_directa(
        store, anio=2024, min_contratos=1, departamento=None, orden=None,
        order_by="tasa_contratos", limit=10,
    )
    assert E_PEQUENA in set(sin_umbral["entidad_sk"])
    assert sin_umbral.iloc[0]["entidad_sk"] == E_PEQUENA  # tops the ranking

    con_umbral, scope = maths.contratacion_directa(
        store, anio=2024, min_contratos=50, departamento=None, orden=None,
        order_by="tasa_contratos", limit=10,
    )
    assert E_PEQUENA not in set(con_umbral["entidad_sk"])
    assert scope["entidades_excluidas_por_umbral"] >= 1


# --- the window-column trap -------------------------------------------------
def test_totales_por_entidad_anio_colapsa_a_un_registro_por_clave(agg_modalidad):
    ea = totales_por_entidad_anio(agg_modalidad)
    assert len(ea) == agg_modalidad.groupby(["entidad_sk", "anio"]).ngroups
    assert not ea.duplicated(subset=["entidad_sk", "anio"]).any()


def test_sumar_las_columnas_de_ventana_sin_deduplicar_infla(agg_modalidad):
    """The trap, demonstrated rather than described.

    E_SIN_VALOR has two modality rows carrying the same contratos_anio=100, so
    the naive national sum counts it twice. Live the inflation is 3.9x on
    count and 3.6x on value.
    """
    ingenuo = agg_modalidad["contratos_anio"].sum()
    correcto = totales_por_entidad_anio(agg_modalidad)["contratos_anio"].sum()

    assert ingenuo > correcto
    # The deduped total must reconcile with the additive base measure.
    assert correcto == agg_modalidad["contratos"].sum()


def test_valor_anio_constante_por_entidad_anio(agg_modalidad):
    """Keeps drop_duplicates honest.

    Deduping on the key is only safe because the window columns are constant
    within it. Verified on the live mart -- 0 violations -- and this is the
    assertion that catches the day that stops being true. Same discipline as
    the ANY_VALUE() note in dim_entidad.
    """
    for col in ("contratos_anio", "valor_anio"):
        distintos = agg_modalidad.groupby(["entidad_sk", "anio"])[col].nunique(
            dropna=False
        )
        assert (distintos <= 1).all(), f"{col} varies within (entidad_sk, anio)"


def test_denominador_derivado_coincide_con_la_columna_de_ventana(store, agg_modalidad):
    """The two ways of getting an entity-year total must agree.

    Entity denominators are re-derived by summing `contratos`; the mart also
    publishes `contratos_anio` from a window function. If those ever diverge,
    the mart changed underneath this file.
    """
    derivado = (
        agg_modalidad.groupby(["entidad_sk", "anio"], as_index=False)["contratos"]
        .sum()
        .rename(columns={"contratos": "derivado"})
    )
    comparado = store.entidad_anio.merge(derivado, on=["entidad_sk", "anio"])
    assert (comparado["derivado"] == comparado["contratos_anio"]).all()


# --- NaN must not reach the JSON encoder ------------------------------------
def test_registros_convierte_nan_en_none():
    """NaN is a float, so Pydantic accepts it into `float | None` and json
    emits a bare NaN token -- invalid JSON that breaks strict parsers."""
    df = pd.DataFrame([{"a": 1.0, "b": float("nan"), "c": None}])
    fila = maths.registros(df)[0]
    assert fila["a"] == 1.0
    assert fila["b"] is None
    assert fila["c"] is None
