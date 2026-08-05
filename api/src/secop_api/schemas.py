"""Response models.

Two of these encode project rules structurally rather than by convention:

  * every model carrying `valor_*` also carries `contratos_sin_valor`, so a
    total can never be read without the count of contracts that reported no
    value at all. SUM() skips NULLs silently; this is the denominator made
    visible.

  * EjecucionEntidad makes `contratos_finalizados` and `cobertura_reporte`
    REQUIRED alongside `ejecucion_mediana`. Emitting a bare median raises
    ValidationError at construction. The rule is not "remember to include
    them" -- it is not expressible without them.
"""
from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field


class Entidad(BaseModel):
    entidad_sk: str
    nit_entidad: str | None = None
    nombre_entidad_display: str | None = None
    departamento: str | None = None
    orden: str | None = None
    sector: str | None = None


# --- Q1 --------------------------------------------------------------------
class ContratacionDirectaEntidad(Entidad):
    contratos_directa: int
    contratos_total: int
    tasa_contratos: float | None = Field(
        description="contratos_directa / contratos_total. Null where the "
        "denominator is zero."
    )
    valor_directa: float | None
    valor_total: float | None
    tasa_valor: float | None = Field(
        description="valor_directa / valor_total. Null where either side is "
        "unreported -- which is not the same as zero."
    )
    contratos_sin_valor: int = Field(
        description="Contracts whose value was nulled at source. Without this "
        "you cannot tell a small total from an unreported one."
    )


class ContratacionDirectaScope(BaseModel):
    anio: int | None
    min_contratos: int
    entidades_evaluadas: int
    entidades_excluidas_por_umbral: int
    order_by: str


class ContratacionDirectaResponse(BaseModel):
    scope: ContratacionDirectaScope
    resultados: list[ContratacionDirectaEntidad]


# --- Q3 --------------------------------------------------------------------
class CierreAnualEntidad(Entidad):
    contratos_nov_dic: int
    contratos_anio: int
    share_contratos: float | None
    valor_nov_dic: float | None
    valor_anio: float | None
    share_valor: float | None
    contratos_sin_valor: int


class CierreAnualScope(BaseModel):
    anio: int
    min_contratos: int
    entidades_evaluadas: int
    entidades_excluidas_por_umbral: int
    order_by: str

    share_nacional_contratos: float | None = Field(
        description="Observed national Nov-Dec share of contract COUNT for "
        "this year. Not a norm and not an expectation: two months is 16.7% of "
        "the year by time, but procurement is not uniform across months."
    )
    share_nacional_valor: float | None = Field(
        description="Observed national Nov-Dec share of contract VALUE for "
        "this year. Runs far above the count share -- the year-end effect is "
        "in contract size, not contract volume. Compare each entity share "
        "against its own national counterpart, never across the two."
    )
    contratos_nacional: int
    contratos_nov_dic_nacional: int
    anio_incompleto: bool = Field(
        description="True when no entity in the country recorded a Nov-Dec "
        "contract this year -- the year has not reached November, or has not "
        "loaded. Shares for such a year are structurally zero, not low."
    )


class CierreAnualResponse(BaseModel):
    scope: CierreAnualScope
    resultados: list[CierreAnualEntidad]


# --- Q4 --------------------------------------------------------------------
class EjecucionEntidad(Entidad):
    # All three required. See the module docstring: a median without its
    # coverage and its denominator measures reporting discipline, not
    # execution, and is wrong even when the number is right.
    contratos_finalizados: int
    contratos_con_pago: int
    cobertura_reporte: float
    ejecucion_mediana: float | None = Field(
        description="Median valor_pagado / valor_del_contrato over the "
        "REPORTING SUBSET only. Null where no finished contract records a "
        "payment -- itself a finding, not a defect. Never read without "
        "cobertura_reporte and contratos_finalizados."
    )


class EjecucionScope(BaseModel):
    definicion: str
    entidades_en_alcance: int
    entidades_en_dim: int
    cobertura_del_universo: float | None
    min_contratos_finalizados: int
    entidades_evaluadas: int
    entidades_excluidas_por_umbral: int
    entidades_sin_pago_reportado: int
    order_by: str


class EjecucionResponse(BaseModel):
    scope: EjecucionScope
    resultados: list[EjecucionEntidad]


# --- Q2 --------------------------------------------------------------------
class Proveedor(BaseModel):
    proveedor_sk: str
    proveedor_display: str | None = None
    documento_proveedor: str | None = None
    contratos: int
    valor_total: float | None
    contratos_sin_valor: int
    share_valor: float | None


class ProveedoresTotales(BaseModel):
    contratos: int
    valor_total: float | None
    contratos_sin_valor: int
    proveedores_distintos: int = Field(
        description="Distinct suppliers for this entity-year, from the live "
        "query. Not summable from agg_entidad_modalidad.proveedores, which is "
        "a COUNT(DISTINCT) per modality group and does not add up."
    )


class ProveedoresConcentracion(BaseModel):
    share_top1: float | None
    share_top5: float | None
    proveedor_desconocido_incluido: bool
    contratos_desconocido: int = Field(
        description="Contracts whose supplier ID was a placeholder sentinel, "
        "mapped to the unknown member. Kept in every denominator; excluded "
        "from the ranked list unless explicitly requested."
    )
    valor_desconocido: float | None


class ProveedoresScope(BaseModel):
    anio: int
    desde: str
    hasta: str
    bytes_facturados: int = Field(
        description="What this query actually cost. Measured per request, not "
        "assumed."
    )
    cache_hit: bool


class ProveedoresResponse(BaseModel):
    entidad: Entidad
    scope: ProveedoresScope
    totales: ProveedoresTotales
    concentracion: ProveedoresConcentracion
    proveedores: list[Proveedor]


# --- health ----------------------------------------------------------------
class HealthResponse(BaseModel):
    status: str
    loaded_at: datetime
    filas: dict[str, int] = Field(
        description="Row counts as loaded. Computed at startup -- the marts "
        "are a daily full rebuild and these drift."
    )
