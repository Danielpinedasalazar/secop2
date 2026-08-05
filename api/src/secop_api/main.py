"""FastAPI application.

The three small marts are read once, at startup, into memory. Q1, Q3 and Q4
are then served with zero BigQuery calls on the hot path; only Q2 goes to the
warehouse, because an entity x supplier aggregate would be larger than the
fact table itself.

There is no TTL cache, no refresh endpoint and no invalidation logic, and that
is a decision rather than an omission. The marts are rebuilt once a day by the
Airflow DAG; Cloud Run scales to zero, so every cold start reloads naturally.
The container's lifetime IS the cache lifetime, and the worst case is one dbt
build stale.
"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import FastAPI, Request, Response, status

from secop_api.config import get_settings
from secop_api.routers import ejecucion, entidades, proveedores
from secop_api.schemas import HealthResponse
from secop_api.store import Store
from secop_api.warehouse import Warehouse

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
log = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.warehouse = None
    app.state.store = None

    # Client construction is inside the try, not before it: resolving ADC is
    # itself a failure point (no credentials, no metadata server), and it is
    # the FIRST thing that breaks in a misconfigured deploy.
    try:
        warehouse = Warehouse(get_settings())
        app.state.warehouse = warehouse
        frames = warehouse.load_startup_tables()
        app.state.store = Store.from_frames(frames)
        log.info("marts loaded: %s", app.state.store.row_counts)
    except Exception:
        # Start anyway, and fail every data route with 503. A container that
        # refuses to boot gives Cloud Run a crash loop and no diagnostics;
        # /health answering "degraded" says what is actually wrong.
        log.exception("startup load failed; serving 503 on data routes")

    yield


app = FastAPI(
    title="SECOP II — API de lectura",
    description=(
        "Cuatro preguntas sobre la contratación pública colombiana, sobre los "
        "marts de SECOP II. Ninguna tasa se almacena: los marts guardan "
        "numeradores y denominadores, y la razón se calcula en el momento de "
        "la agregación, sobre el grupo correcto."
    ),
    version="0.1.0",
    lifespan=lifespan,
)

app.include_router(entidades.router)
app.include_router(proveedores.router)
app.include_router(ejecucion.router)


@app.get("/health", response_model=HealthResponse, tags=["meta"])
def health(request: Request, response: Response) -> HealthResponse:
    store = getattr(request.app.state, "store", None)
    if store is None:
        # 503, not 200-with-a-message. Cloud Run's health checking reads the
        # status code; a degraded container that answers 200 stays in rotation.
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return HealthResponse(
            status="degraded",
            loaded_at=datetime.fromtimestamp(0, tz=timezone.utc),
            filas={},
        )
    return HealthResponse(
        status="ok", loaded_at=store.loaded_at, filas=store.row_counts
    )
