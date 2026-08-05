"""HTTP surface: the four endpoints, /health, and the requests that must be
refused rather than answered."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from secop_api.deps import get_store, get_warehouse
from secop_api.main import app
from tests.conftest import E_GRANDE


@pytest.fixture
def client(store, warehouse):
    app.dependency_overrides[get_store] = lambda: store
    app.dependency_overrides[get_warehouse] = lambda: warehouse
    app.state.store = store
    app.state.warehouse = warehouse
    yield TestClient(app)
    app.dependency_overrides.clear()
    app.state.store = None


def test_health_reporta_conteos_calculados_no_literales(client):
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["filas"] == {
        "dim_entidad": 5,
        "agg_entidad_modalidad": 5,
        "agg_entidad_ejecucion": 3,
    }


def test_health_responde_503_si_la_carga_inicial_fallo():
    """200-with-a-message would leave a degraded container in rotation.

    TestClient without the context manager does not run lifespan, so nothing
    here reaches BigQuery -- the state is set directly.
    """
    app.state.store = None
    r = TestClient(app).get("/health")
    assert r.status_code == 503
    assert r.json()["status"] == "degraded"


def test_q1_responde(client):
    r = client.get("/entidades/contratacion-directa", params={"min_contratos": 1})
    assert r.status_code == 200
    body = r.json()
    assert body["scope"]["min_contratos"] == 1
    assert body["resultados"]


def test_q3_exige_anio(client):
    """Required, not defaulted. Pooling is what reintroduces the partial-year
    contamination the per-year baseline exists to avoid."""
    assert client.get("/entidades/cierre-anual").status_code == 422
    r = client.get("/entidades/cierre-anual", params={"anio": 2024, "min_contratos": 1})
    assert r.status_code == 200
    assert r.json()["scope"]["anio"] == 2024


def test_q2_exige_anio(client):
    """A default would silently return one year to a caller who asked for
    everything, and the URL would not show it."""
    r = client.get(f"/entidades/{E_GRANDE}/proveedores")
    assert r.status_code == 422
    assert any(
        e["loc"][-1] == "anio" and e["type"] == "missing" for e in r.json()["detail"]
    )


def test_q2_devuelve_404_sin_consultar_bigquery(client, warehouse):
    """dim_entidad is already in memory, so a bad key costs nothing instead of
    scanning the fact table."""
    r = client.get("/entidades/" + "9" * 32 + "/proveedores", params={"anio": 2024})
    assert r.status_code == 404
    assert warehouse.calls == []


def test_q2_responde_con_alcance_y_costo(client):
    r = client.get(f"/entidades/{E_GRANDE}/proveedores", params={"anio": 2024})
    assert r.status_code == 200
    body = r.json()
    assert body["scope"]["desde"] == "2024-01-01"
    assert body["scope"]["hasta"] == "2025-01-01"
    assert body["scope"]["bytes_facturados"] == 12_345
    assert body["totales"]["valor_total"] == 1000.0
    assert body["concentracion"]["contratos_desconocido"] == 4


def test_q4_rechaza_anio_en_vez_de_calcular_algo_plausible(client):
    """Medians do not roll up. Answering with a per-year median would mean
    combining medians -- a plausible number that is wrong."""
    r = client.get("/entidades/ejecucion", params={"anio": 2024})
    assert r.status_code == 400
    assert "medianas no se acumulan" in r.json()["detail"]


def test_q4_publica_mediana_cobertura_y_n_juntas(client):
    r = client.get(
        "/entidades/ejecucion", params={"min_contratos_finalizados": 1}
    )
    assert r.status_code == 200
    for fila in r.json()["resultados"]:
        assert "contratos_finalizados" in fila
        assert "cobertura_reporte" in fila
        assert fila["contratos_finalizados"] is not None
        assert fila["cobertura_reporte"] is not None


def test_no_hay_quinto_endpoint(client):
    # Read the OpenAPI schema rather than app.routes: this FastAPI version
    # keeps included routers nested, and the schema is the surface a consumer
    # actually sees.
    rutas = set(app.openapi()["paths"])
    assert rutas == {
        "/health",
        "/entidades/contratacion-directa",
        "/entidades/cierre-anual",
        "/entidades/ejecucion",
        "/entidades/{entidad_sk}/proveedores",
    }
