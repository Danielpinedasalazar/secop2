/**
 * The API contract, hand-written from /openapi.json.
 *
 * Hand-written rather than generated because the nullability is the contract.
 * A generator emits `number | null` correctly, but it emits it as one more
 * field among forty; here the null fields carry the comment saying what the
 * null means, and that comment is the thing a reader needs. Verified against
 * the live schema on 2026-08-05 (FastAPI, OpenAPI 3.1).
 *
 * The rule for this file: any field the schema publishes as
 * `anyOf: [{number}, {null}]` is `number | null` here. Never `number`, never
 * optional, never widened with a default. If it can be unreported, the type
 * says so and every consumer has to answer for it.
 */

/** Entity identity, carried by every result row. */
export interface Entidad {
  /** 32 lowercase hex chars. Not validated as hex by the API -- see client.ts. */
  entidad_sk: string;
  // Every descriptive field is nullable in dim_entidad. An entity with no
  // display name is rare but real, and rendering "null" or "" in a ranking is
  // worse than rendering the NIT.
  nit_entidad: string | null;
  nombre_entidad_display: string | null;
  departamento: string | null;
  orden: string | null;
  sector: string | null;
}

// --- Q1: direct contracting ------------------------------------------------

export interface ContratacionDirectaEntidad extends Entidad {
  contratos_directa: number;
  contratos_total: number;
  /** contratos_directa / contratos_total. Null where the denominator is zero. */
  tasa_contratos: number | null;
  valor_directa: number | null;
  valor_total: number | null;
  /** valor_directa / valor_total. Null where either side is unreported. */
  tasa_valor: number | null;
  /** Contracts whose value was nulled at source. Travels with every valor_*. */
  contratos_sin_valor: number;
}

export interface ContratacionDirectaScope {
  anio: number | null;
  min_contratos: number;
  /**
   * Counted BEFORE the departamento/orden filters (store.py:213). With a
   * department selected these remain national figures, and the UI has to say so.
   */
  entidades_evaluadas: number;
  entidades_excluidas_por_umbral: number;
  order_by: ContratacionDirectaOrderBy;
}

export interface ContratacionDirectaResponse {
  scope: ContratacionDirectaScope;
  resultados: ContratacionDirectaEntidad[];
}

// --- Q3: end-of-year rush --------------------------------------------------

export interface CierreAnualEntidad extends Entidad {
  contratos_nov_dic: number;
  contratos_anio: number;
  share_contratos: number | null;
  valor_nov_dic: number | null;
  valor_anio: number | null;
  share_valor: number | null;
  contratos_sin_valor: number;
}

export interface CierreAnualScope {
  anio: number;
  min_contratos: number;
  entidades_evaluadas: number;
  entidades_excluidas_por_umbral: number;
  order_by: CierreAnualOrderBy;
  /**
   * The observed national Nov-Dec share for this year -- not a norm.
   *
   * Nullable, which the brief did not anticipate: no entity share may be
   * rendered without its national counterpart, so the baseline itself needs the
   * "not reported" treatment when it is absent.
   */
  share_nacional_contratos: number | null;
  share_nacional_valor: number | null;
  contratos_nacional: number;
  contratos_nov_dic_nacional: number;
  /**
   * True when no entity in the country recorded a Nov-Dec contract this year.
   * Shares for such a year are structurally zero, not low.
   */
  anio_incompleto: boolean;
}

export interface CierreAnualResponse {
  scope: CierreAnualScope;
  resultados: CierreAnualEntidad[];
}

// --- Q4: reporting coverage and execution ----------------------------------

export interface EjecucionEntidad extends Entidad {
  contratos_finalizados: number;
  contratos_con_pago: number;
  /** Non-nullable: the threshold is `ge=1`, so the denominator is never zero. */
  cobertura_reporte: number;
  /**
   * Median paid/contracted over the REPORTING SUBSET only. Null where no
   * finished contract records a payment -- a finding, not a defect.
   *
   * Never render this without cobertura_reporte and contratos_finalizados;
   * the component props type enforces it.
   */
  ejecucion_mediana: number | null;
}

export interface EjecucionScope {
  /** The mart's filters, in Spanish, from the API. Rendered verbatim. */
  definicion: string;
  entidades_en_alcance: number;
  entidades_en_dim: number;
  cobertura_del_universo: number | null;
  min_contratos_finalizados: number;
  entidades_evaluadas: number;
  entidades_excluidas_por_umbral: number;
  /** Entities whose median is null across the whole mart, not just this page. */
  entidades_sin_pago_reportado: number;
  order_by: EjecucionOrderBy;
}

export interface EjecucionResponse {
  scope: EjecucionScope;
  resultados: EjecucionEntidad[];
}

// --- Q2: supplier concentration --------------------------------------------

export interface Proveedor {
  proveedor_sk: string;
  proveedor_display: string | null;
  documento_proveedor: string | null;
  contratos: number;
  valor_total: number | null;
  contratos_sin_valor: number;
  /** Share of the ENTITY total, which always includes the unknown member. */
  share_valor: number | null;
}

export interface ProveedoresTotales {
  contratos: number;
  valor_total: number | null;
  contratos_sin_valor: number;
  proveedores_distintos: number;
}

export interface ProveedoresConcentracion {
  share_top1: number | null;
  share_top5: number | null;
  proveedor_desconocido_incluido: boolean;
  /**
   * Contracts whose supplier ID was a placeholder sentinel. Kept in every
   * denominator, excluded from the ranked list unless explicitly requested,
   * and always disclosed.
   */
  contratos_desconocido: number;
  valor_desconocido: number | null;
}

export interface ProveedoresScope {
  anio: number;
  desde: string;
  hasta: string;
  /** What this one query actually cost. Measured per request, not assumed. */
  bytes_facturados: number;
  /** A BigQuery cache hit bills nothing; bytes_facturados reads 0 with it. */
  cache_hit: boolean;
}

export interface ProveedoresResponse {
  entidad: Entidad;
  scope: ProveedoresScope;
  totales: ProveedoresTotales;
  concentracion: ProveedoresConcentracion;
  proveedores: Proveedor[];
}

// --- health ----------------------------------------------------------------

export interface HealthResponse {
  /** "ok" with 200, "degraded" with 503. Branch on this before loaded_at. */
  status: "ok" | "degraded";
  /** ISO 8601. The epoch sentinel 1970-01-01T00:00:00Z when degraded. */
  loaded_at: string;
  /** Row counts as loaded. Empty object when degraded. */
  filas: Record<string, number>;
}

// --- query parameters ------------------------------------------------------

export type ContratacionDirectaOrderBy = "tasa_valor" | "tasa_contratos";
/** Not `tasa_*`. Q3's enum differs from Q1's despite the shared param shape. */
export type CierreAnualOrderBy = "share_valor" | "share_contratos";
export type EjecucionOrderBy = "ejecucion_mediana" | "cobertura_reporte";

export interface ContratacionDirectaParams {
  anio?: number | null;
  min_contratos?: number;
  departamento?: string | null;
  orden?: string | null;
  order_by?: ContratacionDirectaOrderBy;
  limit?: number;
}

export interface CierreAnualParams {
  /** Required. The national baseline must be per-year. */
  anio: number;
  min_contratos?: number;
  departamento?: string | null;
  orden?: string | null;
  order_by?: CierreAnualOrderBy;
  limit?: number;
}

export interface EjecucionParams {
  min_contratos_finalizados?: number;
  departamento?: string | null;
  orden?: string | null;
  order_by?: EjecucionOrderBy;
  limit?: number;
  // No `anio`. The API returns 400 for it, deliberately: medians do not roll
  // up. Leaving it out of the type means the mistake cannot be typed.
}

export interface ProveedoresParams {
  /** Required. Concentration is a year-scoped question. */
  anio: number;
  top?: number;
  incluir_desconocido?: boolean;
}

/** The API's defaults, mirrored so the UI can show them without a round trip. */
export const API_DEFAULTS = {
  minContratos: 50,
  minContratosFinalizados: 30,
  limit: 25,
  limitMax: 200,
  top: 10,
  topMax: 50,
} as const;
