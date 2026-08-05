"""Q4's rule: the median is never published without its coverage and its n."""
from __future__ import annotations

import pandas as pd
import pytest
from pydantic import ValidationError

from secop_api import store as maths
from secop_api.schemas import EjecucionEntidad
from tests.conftest import E_GRANDE, E_SIN_PAGO, E_UN_FINALIZADO


def test_no_se_puede_construir_una_mediana_sin_cobertura_ni_n():
    """The rule is structural, not a convention to remember.

    A bare median measures reporting discipline, not execution. Making the two
    denominators required fields on the same model means the wrong response is
    not expressible -- it raises at construction rather than shipping.
    """
    with pytest.raises(ValidationError):
        EjecucionEntidad(entidad_sk="a" * 32, ejecucion_mediana=0.9)

    with pytest.raises(ValidationError):
        EjecucionEntidad(
            entidad_sk="a" * 32,
            ejecucion_mediana=0.9,
            contratos_finalizados=100,
            # cobertura_reporte missing
            contratos_con_pago=80,
        )

    ok = EjecucionEntidad(
        entidad_sk="a" * 32,
        ejecucion_mediana=0.9,
        contratos_finalizados=100,
        contratos_con_pago=80,
        cobertura_reporte=0.8,
    )
    assert ok.ejecucion_mediana == 0.9


def test_mediana_nula_sobrevive_como_null_no_como_cero(store):
    """E_SIN_PAGO has 50 finished contracts and no payment recorded on any.

    Coercing that to 0.0 would manufacture a 0% execution rate out of a
    reporting gap -- the exact error Q4 was respecified to avoid. It stays
    null, and it stays IN the response.
    """
    df, scope = maths.ejecucion(
        store, min_finalizados=1, departamento=None, orden=None,
        order_by="ejecucion_mediana", limit=10,
    )
    fila = df[df["entidad_sk"] == E_SIN_PAGO].iloc[0]

    assert pd.isna(fila["ejecucion_mediana"])
    assert fila["contratos_finalizados"] == 50
    assert fila["cobertura_reporte"] == 0.0
    assert scope["entidades_sin_pago_reportado"] == 1

    # And it serialises as null, not NaN.
    assert maths.registros(df[df["entidad_sk"] == E_SIN_PAGO])[0][
        "ejecucion_mediana"
    ] is None


def test_entidades_sin_mediana_no_se_eliminan_del_ranking(store):
    df, _ = maths.ejecucion(
        store, min_finalizados=1, departamento=None, orden=None,
        order_by="ejecucion_mediana", limit=10,
    )
    assert E_SIN_PAGO in set(df["entidad_sk"])
    # ...but they sort last rather than displacing entities with a real rate.
    assert df.iloc[-1]["entidad_sk"] == E_SIN_PAGO


def test_umbral_excluye_la_entidad_de_un_contrato(store):
    """min(contratos_finalizados) is 1 on the live mart. One contract paid in
    full is a median of 1.00 at the top of the ranking."""
    sin_umbral, _ = maths.ejecucion(
        store, min_finalizados=1, departamento=None, orden=None,
        order_by="ejecucion_mediana", limit=10,
    )
    assert sin_umbral.iloc[0]["entidad_sk"] == E_UN_FINALIZADO

    con_umbral, scope = maths.ejecucion(
        store, min_finalizados=30, departamento=None, orden=None,
        order_by="ejecucion_mediana", limit=10,
    )
    assert E_UN_FINALIZADO not in set(con_umbral["entidad_sk"])
    assert con_umbral.iloc[0]["entidad_sk"] == E_GRANDE
    assert scope["entidades_excluidas_por_umbral"] == 1


def test_cobertura_se_calcula_no_se_almacena(store):
    df, _ = maths.ejecucion(
        store, min_finalizados=1, departamento=None, orden=None,
        order_by="cobertura_reporte", limit=10,
    )
    fila = df[df["entidad_sk"] == E_GRANDE].iloc[0]
    assert fila["cobertura_reporte"] == pytest.approx(80 / 100)


def test_el_alcance_se_publica_con_los_resultados(store):
    """A consumer must be able to tell these numbers do not describe all
    contracts."""
    _, scope = maths.ejecucion(
        store, min_finalizados=1, departamento=None, orden=None,
        order_by="cobertura_reporte", limit=10,
    )
    assert "2022-01-01" in scope["definicion"]
    assert "Comodato" in scope["definicion"]
    assert scope["entidades_en_alcance"] == 3
    assert scope["entidades_en_dim"] == 5
    assert scope["cobertura_del_universo"] == pytest.approx(0.6)
