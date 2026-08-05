"""Q1 and Q3. Both served entirely from memory off agg_entidad_modalidad."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, Query

from secop_api import store as maths
from secop_api.config import Settings, get_settings
from secop_api.deps import get_store
from secop_api.schemas import (
    CierreAnualResponse,
    ContratacionDirectaResponse,
)
from secop_api.store import Store

router = APIRouter(prefix="/entidades", tags=["entidades"])


@router.get(
    "/contratacion-directa",
    response_model=ContratacionDirectaResponse,
    summary="Q1 — tasa de contratación directa por entidad",
    description=(
        "Tasa por conteo y por valor. Ambas, porque difieren: la contratación "
        "directa es el 78% de los contratos del país, así que la señal está en "
        "la desviación frente a los pares, no en el número absoluto. "
        "`contratos_total` y `valor_total` se publican junto a las tasas para "
        "que esa comparación sea posible.\n\n"
        "`anio` es opcional aquí y obligatorio en `/cierre-anual`: esta razón "
        "toma numerador y denominador de las mismas filas, así que un año "
        "parcial no la sesga."
    ),
)
def contratacion_directa(
    store: Store = Depends(get_store),
    settings: Settings = Depends(get_settings),
    anio: int | None = Query(None, ge=2015, le=2100),
    min_contratos: int | None = Query(
        None,
        ge=1,
        description="Denominador mínimo. Sin él, una entidad con 3 contratos, "
        "los 3 directos, encabeza el ranking con 100%.",
    ),
    departamento: str | None = Query(None),
    orden: str | None = Query(None, description="Nacional / Territorial."),
    order_by: Literal["tasa_valor", "tasa_contratos"] = Query("tasa_valor"),
    limit: int | None = Query(None, ge=1),
) -> ContratacionDirectaResponse:
    df, scope = maths.contratacion_directa(
        store,
        anio=anio,
        min_contratos=min_contratos or settings.min_contratos_default,
        departamento=departamento,
        orden=orden,
        order_by=order_by,
        limit=min(limit or settings.limit_default, settings.limit_max),
    )
    return ContratacionDirectaResponse(
        scope=scope, resultados=maths.registros(df)
    )


@router.get(
    "/cierre-anual",
    response_model=CierreAnualResponse,
    summary="Q3 — concentración de firmas en noviembre y diciembre",
    description=(
        "Participación de nov-dic sobre el año, por conteo y por valor, "
        "calculada en consulta a partir de medidas aditivas.\n\n"
        "`anio` es obligatorio y no puede agruparse: la cifra nacional se "
        "calcula por año, nunca acumulada. Acumularla arrastra el año en "
        "curso, cuyo numerador de nov-dic es cero por construcción mientras "
        "su denominador sí acumula meses.\n\n"
        "El `scope` trae la participación nacional observada del mismo año. "
        "Observada, no esperada: dos meses son el 16,7% del año en tiempo, "
        "pero la contratación no se distribuye de forma uniforme entre meses."
    ),
)
def cierre_anual(
    store: Store = Depends(get_store),
    settings: Settings = Depends(get_settings),
    anio: int = Query(..., ge=2015, le=2100),
    min_contratos: int | None = Query(None, ge=1),
    departamento: str | None = Query(None),
    orden: str | None = Query(None),
    order_by: Literal["share_valor", "share_contratos"] = Query("share_valor"),
    limit: int | None = Query(None, ge=1),
) -> CierreAnualResponse:
    df, scope = maths.cierre_anual(
        store,
        anio=anio,
        min_contratos=min_contratos or settings.min_contratos_default,
        departamento=departamento,
        orden=orden,
        order_by=order_by,
        limit=min(limit or settings.limit_default, settings.limit_max),
    )
    return CierreAnualResponse(scope=scope, resultados=maths.registros(df))
