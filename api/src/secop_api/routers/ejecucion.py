"""Q4. Reporting coverage and median execution, published together."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status

from secop_api import store as maths
from secop_api.config import Settings, get_settings
from secop_api.deps import get_store
from secop_api.schemas import EjecucionResponse
from secop_api.store import Store

router = APIRouter(prefix="/entidades", tags=["ejecucion"])


@router.get(
    "/ejecucion",
    response_model=EjecucionResponse,
    summary="Q4 — cobertura de reporte y ejecución mediana",
    description=(
        "Dos métricas, siempre juntas. El ranking ingenuo por 'tasa de "
        "ejecución' mide disciplina de reporte, no ejecución: una entidad que "
        "nunca reporta `valor_pagado` se ve idéntica a una que nunca ejecutó. "
        "Por eso se publican cobertura, mediana y n; la mediana sola es "
        "incorrecta aunque el número esté bien.\n\n"
        "No existe el parámetro `anio`, y no es un olvido. La métrica es una "
        "mediana, y las medianas no se acumulan: no se pueden combinar "
        "medianas anuales en una mediana plurianual. El mart está construido "
        "exactamente en el grano en el que se publica."
    ),
)
def ejecucion(
    store: Store = Depends(get_store),
    settings: Settings = Depends(get_settings),
    min_contratos_finalizados: int | None = Query(
        None,
        ge=1,
        description="Denominador mínimo. En vivo, el mínimo real es 1: un "
        "único contrato pagado completo da mediana 1,00 y encabeza el ranking.",
    ),
    departamento: str | None = Query(None),
    orden: str | None = Query(None),
    order_by: Literal["ejecucion_mediana", "cobertura_reporte"] = Query(
        "cobertura_reporte"
    ),
    limit: int | None = Query(None, ge=1),
    anio: int | None = Query(
        None,
        include_in_schema=False,
        description="No soportado. Ver el 400 que devuelve.",
    ),
) -> EjecucionResponse:
    if anio is not None:
        # Rejected rather than answered. Serving a per-year median here would
        # mean either recomputing it from the fact table at a grain the mart
        # does not carry, or combining medians -- which produces a plausible
        # number that is wrong.
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            detail=(
                "El parámetro 'anio' no está soportado en Q4. La métrica es "
                "una mediana y las medianas no se acumulan: una mediana por "
                "año no puede combinarse en una mediana plurianual. "
                "agg_entidad_ejecucion está construido con grano de entidad "
                "precisamente por eso."
            ),
        )

    df, scope = maths.ejecucion(
        store,
        min_finalizados=(
            min_contratos_finalizados or settings.min_finalizados_default
        ),
        departamento=departamento,
        orden=orden,
        order_by=order_by,
        limit=min(limit or settings.limit_default, settings.limit_max),
    )
    return EjecucionResponse(scope=scope, resultados=maths.registros(df))
