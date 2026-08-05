"""Q2. The only endpoint that touches fct_contratos."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Path, Query, status

from secop_api import store as maths
from secop_api.config import Settings, get_settings
from secop_api.deps import get_store, get_warehouse
from secop_api.schemas import Entidad, ProveedoresResponse
from secop_api.store import Store
from secop_api.warehouse import Warehouse

router = APIRouter(prefix="/entidades", tags=["proveedores"])


@router.get(
    "/{entidad_sk}/proveedores",
    response_model=ProveedoresResponse,
    summary="Q2 — concentración de proveedores de una entidad",
    description=(
        "Consulta en vivo contra `fct_contratos`, unida a `dim_proveedor`. Es "
        "el único endpoint que toca la tabla de hechos: un agregado "
        "entidad x proveedor sería más grande que la propia tabla de hechos "
        "(5.598 entidades x 1,2M proveedores).\n\n"
        "`anio` es obligatorio, y no por costo. La concentración es una "
        "pregunta con año: el principal proveedor de una entidad en 2019 y en "
        "2024 son hechos sobre administraciones distintas, y promediarlos "
        "dice menos, no más. Q1 y Q3 son entidad x año; este endpoint "
        "mantiene el tablero en un solo grano.\n\n"
        "El proveedor desconocido — los contratos cuyo documento era un "
        "centinela — permanece en todos los denominadores y se excluye de la "
        "lista salvo petición explícita. Sacarlo del denominador inflaría la "
        "participación de todos los proveedores reales."
    ),
)
def proveedores(
    entidad_sk: str = Path(..., min_length=32, max_length=32),
    anio: int = Query(
        ...,
        ge=2015,
        le=2100,
        description="Obligatorio, sin valor por defecto. Un valor por defecto "
        "devolvería un año a quien pidió todo, sin que se note en la URL.",
    ),
    top: int | None = Query(None, ge=1),
    incluir_desconocido: bool = Query(False),
    store: Store = Depends(get_store),
    warehouse: Warehouse = Depends(get_warehouse),
    settings: Settings = Depends(get_settings),
) -> ProveedoresResponse:
    fila = store.dim_entidad[store.dim_entidad["entidad_sk"] == entidad_sk]
    if fila.empty:
        # Checked in memory, before the query. dim_entidad is already loaded,
        # so a bad key costs nothing instead of scanning the fact table.
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            detail=f"entidad_sk {entidad_sk} no existe en dim_entidad.",
        )

    df, cost = warehouse.top_proveedores(entidad_sk, anio)
    ranked, totales, concentracion = maths.resumen_proveedores(
        df,
        top=min(top or 10, settings.top_proveedores_max),
        incluir_desconocido=incluir_desconocido,
    )

    entidad = maths.registros(
        fila[
            [
                "entidad_sk",
                "nit_entidad",
                "nombre_entidad_display",
                "departamento",
                "orden",
                "sector",
            ]
        ]
    )[0]

    return ProveedoresResponse(
        entidad=Entidad(**entidad),
        scope={
            "anio": anio,
            "desde": f"{anio}-01-01",
            "hasta": f"{anio + 1}-01-01",
            "bytes_facturados": cost.bytes_billed,
            "cache_hit": cost.cache_hit,
        },
        totales=totales,
        concentracion=concentracion,
        proveedores=maths.registros(ranked),
    )
