"""Request-scoped access to the things built once at startup."""
from __future__ import annotations

from fastapi import HTTPException, Request, status

from secop_api.store import Store
from secop_api.warehouse import Warehouse


def get_store(request: Request) -> Store:
    store = getattr(request.app.state, "store", None)
    if store is None:
        # The startup load failed. Serving an empty ranking would be worse
        # than serving nothing: it looks like an answer.
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Marts not loaded; this container is not ready to serve.",
        )
    return store


def get_warehouse(request: Request) -> Warehouse:
    warehouse = getattr(request.app.state, "warehouse", None)
    if warehouse is None:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="BigQuery client not initialised.",
        )
    return warehouse
