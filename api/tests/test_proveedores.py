"""Q2: the unknown member, the denominators, and the cost guard."""
from __future__ import annotations

import pytest

from secop_api import store as maths
from secop_api.warehouse import UNKNOWN_PROVEEDOR_SK


# --- the unknown member -----------------------------------------------------
def test_el_desconocido_no_aparece_como_proveedor_real(proveedores_df):
    """It ranked 8th by value with a 2.2% share in a live 2024 drill-down.

    Reported as a supplier it is a placeholder masquerading as concentration.
    """
    ranked, _, concentracion = maths.resumen_proveedores(
        proveedores_df, top=10, incluir_desconocido=False
    )
    assert UNKNOWN_PROVEEDOR_SK not in set(ranked["proveedor_sk"])
    # Excluded from the list, never from the disclosure.
    assert concentracion["contratos_desconocido"] == 4
    assert concentracion["valor_desconocido"] == 100.0
    assert concentracion["proveedor_desconocido_incluido"] is False


def test_el_desconocido_permanece_en_el_denominador(proveedores_df):
    """The load-bearing half of the rule.

    Total value is 1000, of which the unknown member is 100. Supplier UNO is
    600, so its share is 0.60. Dropping the unknown member from the denominator
    would give 600/900 = 0.67 and inflate every real supplier.
    """
    ranked, totales, _ = maths.resumen_proveedores(
        proveedores_df, top=10, incluir_desconocido=False
    )
    assert totales["valor_total"] == 1000.0
    assert totales["contratos"] == 19
    assert ranked.iloc[0]["share_valor"] == pytest.approx(0.60)
    assert ranked.iloc[0]["share_valor"] != pytest.approx(600 / 900)


def test_se_puede_pedir_explicitamente(proveedores_df):
    ranked, _, concentracion = maths.resumen_proveedores(
        proveedores_df, top=10, incluir_desconocido=True
    )
    assert UNKNOWN_PROVEEDOR_SK in set(ranked["proveedor_sk"])
    assert concentracion["proveedor_desconocido_incluido"] is True


def test_las_participaciones_nunca_suman_mas_de_uno(proveedores_df):
    ranked, _, _ = maths.resumen_proveedores(
        proveedores_df, top=10, incluir_desconocido=True
    )
    assert ranked["share_valor"].sum() == pytest.approx(1.0)


# --- concentration is meaningless without size ------------------------------
def test_la_concentracion_viaja_con_el_tamano(proveedores_df):
    """100% across one supplier and two contracts is noise. The counts that
    make that legible are part of the same response."""
    _, totales, concentracion = maths.resumen_proveedores(
        proveedores_df, top=10, incluir_desconocido=False
    )
    assert concentracion["share_top1"] == pytest.approx(0.60)
    assert concentracion["share_top5"] == pytest.approx(0.90)
    assert totales["proveedores_distintos"] == 3
    assert totales["contratos"] == 19
    # The unreported-value count travels with the total, as everywhere else.
    assert totales["contratos_sin_valor"] == 3


def test_entidad_anio_vacio_no_revienta(proveedores_df):
    vacio = proveedores_df.iloc[0:0]
    ranked, totales, concentracion = maths.resumen_proveedores(
        vacio, top=10, incluir_desconocido=False
    )
    assert len(ranked) == 0
    assert totales["contratos"] == 0
    assert concentracion["share_top1"] is None


# --- the live query ---------------------------------------------------------
def test_la_consulta_filtra_por_entidad_y_acota_la_fecha(warehouse):
    """Both are mandatory on any query against the fact table.

    entidad_sk is correctness -- measured, the clustering prunes zero bytes, so
    it buys nothing on cost. The date bound is the lever that does work:
    449 MiB unbounded against 163 MiB for one year.
    """
    warehouse.top_proveedores("f" * 32, 2024)
    sql, job_config = warehouse.calls[0]

    assert "entidad_sk = @entidad_sk" in sql
    assert "fecha_de_firma >= @desde" in sql
    assert "fecha_de_firma <  @hasta" in sql

    # ScalarQueryParameter coerces the DATE literal to a datetime.date.
    params = {p.name: str(p.value) for p in job_config.query_parameters}
    assert params["entidad_sk"] == "f" * 32
    assert params["desde"] == "2024-01-01"
    assert params["hasta"] == "2025-01-01"


def test_toda_consulta_en_vivo_lleva_techo_de_bytes(warehouse):
    """A runaway query should fail, not bill.

    384 MiB is deliberately below the 449 MiB an unbounded single-entity scan
    costs, so dropping the date filter fails the job instead of billing it.
    """
    warehouse.top_proveedores("f" * 32, 2024)
    _, job_config = warehouse.calls[0]

    assert job_config.maximum_bytes_billed == 402_653_184
    assert job_config.maximum_bytes_billed < 449 * 1_048_576


def test_la_api_nunca_toca_raw_ni_staging(warehouse):
    warehouse.top_proveedores("f" * 32, 2024)
    warehouse.load_startup_tables()

    for sql, _ in warehouse.calls:
        assert "secop_raw" not in sql
        assert "secop_staging" not in sql
        assert "secop_marts" in sql


def test_el_costo_real_se_registra(warehouse):
    """Cost awareness, measured rather than assumed."""
    _, cost = warehouse.top_proveedores("f" * 32, 2024)
    assert cost.bytes_billed == 12_345
    assert cost.mib_billed == pytest.approx(0.0, abs=0.1)
