"""Q3: the Nov-Dec share, and the national figure it is read against."""
from __future__ import annotations

import pytest

from secop_api import store as maths
from tests.conftest import E_GRANDE, E_SIN_VALOR


def test_share_se_calcula_en_consulta_desde_medidas_aditivas(store):
    """contratos_nov_dic and valor_nov_dic are carried as measures, not as
    extra grain -- adding month would multiply rows ~12x to answer a question
    about two months. The share is computed here."""
    df, _ = maths.cierre_anual(
        store, anio=2024, min_contratos=1, departamento=None, orden=None,
        order_by="share_contratos", limit=10,
    )
    fila = df[df["entidad_sk"] == E_GRANDE].iloc[0]
    assert fila["contratos_nov_dic"] == 9
    assert fila["contratos_anio"] == 99
    assert fila["share_contratos"] == pytest.approx(9 / 99)
    assert fila["share_valor"] == pytest.approx(50_000 / 99_000)


def test_la_cifra_nacional_deduplica_antes_de_sumar(store):
    """The window-column trap, at the point where it would actually bite.

    E_SIN_VALOR carries contratos_anio=100 on two modality rows. Summing the
    raw column nationally counts it twice and inflates the denominator, which
    would understate every entity's share against it. Live the inflation is
    3.9x on count.
    """
    nacional = maths.share_nacional_nov_dic(store, 2024)

    # 99 (E_GRANDE) + 3 (E_PEQUENA) + 100 (E_SIN_VALOR) = 202
    assert nacional["contratos_nacional"] == 202
    # The naive sum would be 302: E_SIN_VALOR's 100 counted on both its rows.
    ingenuo = store.agg_modalidad[store.agg_modalidad["anio"] == 2024][
        "contratos_anio"
    ].sum()
    assert ingenuo == 302
    assert nacional["contratos_nacional"] < ingenuo

    assert nacional["contratos_nov_dic_nacional"] == 27  # 9 + 3 + 10 + 5
    assert nacional["share_nacional_contratos"] == pytest.approx(27 / 202)


def test_la_cifra_nacional_es_del_ano_pedido_no_acumulada(store):
    """Pooling across years drags in the current one, whose Nov-Dec numerator
    is structurally zero against a full year-to-date denominator."""
    n2023 = maths.share_nacional_nov_dic(store, 2023)
    n2024 = maths.share_nacional_nov_dic(store, 2024)

    assert n2023["anio"] == 2023
    assert n2023["contratos_nacional"] == 1
    assert n2024["contratos_nacional"] == 202
    assert n2023["share_nacional_contratos"] != n2024["share_nacional_contratos"]


def test_ano_incompleto_se_deriva_de_los_datos(store):
    """Not a check against the clock. A year with no Nov-Dec contract anywhere
    has not reached November, or has not loaded -- either way its shares are
    not comparable, and saying so beats publishing a structural zero."""
    assert maths.share_nacional_nov_dic(store, 2023)["anio_incompleto"] is False

    vacio = maths.share_nacional_nov_dic(store, 2099)
    assert vacio["anio_incompleto"] is True
    assert vacio["share_nacional_contratos"] is None


def test_las_dos_cifras_nacionales_se_publican_por_separado(store):
    """Live, the national Nov-Dec share is 11-16% by count but 26-32% by
    value: the year-end effect is in contract size, not contract volume.
    Comparing an entity's value share against a count baseline would mislead,
    so both travel and neither substitutes for the other."""
    _, scope = maths.cierre_anual(
        store, anio=2024, min_contratos=1, departamento=None, orden=None,
        order_by="share_valor", limit=10,
    )
    assert "share_nacional_contratos" in scope
    assert "share_nacional_valor" in scope
    assert scope["share_nacional_contratos"] != scope["share_nacional_valor"]


def test_valor_nov_dic_no_reportado_no_es_cero(store):
    """E_SIN_VALOR signed 15 Nov-Dec contracts and reported no value on any.

    The count share is real; the value share is unknown. Publishing 0.0 there
    would read as "signed nothing of value in Nov-Dec".
    """
    df, _ = maths.cierre_anual(
        store, anio=2024, min_contratos=1, departamento=None, orden=None,
        order_by="share_contratos", limit=10,
    )
    fila = df[df["entidad_sk"] == E_SIN_VALOR].iloc[0]
    assert fila["contratos_nov_dic"] == 15
    assert fila["share_contratos"] == pytest.approx(15 / 100)
    assert maths.registros(df[df["entidad_sk"] == E_SIN_VALOR])[0][
        "share_valor"
    ] is None
