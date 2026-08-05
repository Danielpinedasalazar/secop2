import "server-only";

import type {
  CierreAnualParams,
  CierreAnualResponse,
  ContratacionDirectaParams,
  ContratacionDirectaResponse,
  EjecucionParams,
  EjecucionResponse,
  HealthResponse,
  ProveedoresParams,
  ProveedoresResponse,
} from "./types";

/**
 * The only module that knows the API's base URL.
 *
 * `import "server-only"` is not decoration. The upstream sends no CORS headers
 * and answers OPTIONS with 405 (verified 2026-08-05), so a browser fetch is
 * blocked by the preflight -- and the failure surfaces as an opaque network
 * error in the console, not as anything that names the cause. This import turns
 * "someone imported the client into a Client Component" into a build error with
 * a stack trace, which is the difference between a five-minute fix and an hour.
 *
 * SECOP_API_URL is deliberately not NEXT_PUBLIC_: prefixing it would inline the
 * value into the client bundle and invite exactly the call that cannot work.
 */
const BASE_URL = (
  process.env.SECOP_API_URL ?? "https://secop-api-ukfgdstu2q-uc.a.run.app"
).replace(/\/+$/, "");

/**
 * Cache lifetimes, in seconds.
 *
 * The marts are rebuilt once a day by the Airflow DAG and the API is itself a
 * daily-stale in-memory cache, so an hour is well inside the data's own
 * resolution. Two costs make this load-bearing rather than tidy: Cloud Run
 * scales to zero and an uncached request pays a ~25 s cold start, and Q2 bills
 * ~163 MiB of BigQuery against a 50 GiB/day per-user quota -- about 314 calls.
 *
 * One value for everything, including /health, and that is deliberate.
 *
 * A route's revalidation interval is the LOWEST of any fetch on it -- measured,
 * not assumed: a page calling getHealth() at 300 and getEjecucion() at 3600
 * built as `Revalidate 5m`, re-fetching the ranking twelve times more often
 * than its data can change. Harmless there, because Q1/Q3/Q4 cost nothing. Not
 * harmless the day someone drops a freshness stamp onto the Q2 page: 288
 * drill-downs a day at ~163 MiB is 46 GiB against a 50 GiB quota, and the site
 * goes down some afternoon for a reason nobody can see in the diff.
 *
 * A shorter interval on /health bought nothing anyway. The marts are rebuilt
 * once a day, so `loaded_at` at 5-minute resolution and at 1-hour resolution
 * are the same answer.
 */
export const REVALIDATE = {
  /** Q1, Q3, Q4 -- served from the API's memory, no warehouse cost. */
  rankings: 3600,
  /** Q2 -- the only endpoint that bills BigQuery. */
  drilldown: 3600,
  health: 3600,
} as const;

/** 32 hex chars, the shape dbt's md5 surrogate key produces. */
const ENTIDAD_SK_PATTERN = /^[0-9a-f]{32}$/i;

/**
 * Whether a string can possibly be an entidad_sk.
 *
 * Checked here because the API does not check it: the path param is declared
 * `min_length=32, max_length=32` with no alphabet (proveedores.py:37), so 32
 * non-hex characters reach dim_entidad and come back 404, while a wrong length
 * is a 422. Both mean "no such entity" to a reader. Screening the shape locally
 * turns a garbage URL into a not-found page without waking a scaled-to-zero
 * container.
 */
export function isEntidadSk(value: string): boolean {
  return ENTIDAD_SK_PATTERN.test(value);
}

/** A non-2xx from the upstream, carrying enough to choose the right UI state. */
export class SecopApiError extends Error {
  constructor(
    readonly status: number,
    /** FastAPI's `detail`, when the body parsed. Spanish, and worth showing. */
    readonly detail: string | null,
    readonly url: string,
  ) {
    super(`SECOP API ${status} for ${url}${detail ? `: ${detail}` : ""}`);
    this.name = "SecopApiError";
  }
}

/**
 * The API's startup load failed, or Cloud Run has no healthy instance.
 *
 * Distinct from a generic error because the honest message differs: the data is
 * unavailable right now, which is not the same as the page being broken.
 */
export function isDegraded(error: unknown): boolean {
  return error instanceof SecopApiError && error.status === 503;
}

/** No such entity. 404 from dim_entidad, 422 from the length check. */
export function isNotFound(error: unknown): boolean {
  return (
    error instanceof SecopApiError &&
    (error.status === 404 || error.status === 422)
  );
}

type QueryValue = string | number | boolean | null | undefined;

function buildUrl(path: string, params: Record<string, QueryValue>): string {
  const url = new URL(`${BASE_URL}${path}`);
  for (const [key, value] of Object.entries(params)) {
    // Omitted, not sent empty. The API distinguishes "no min_contratos" (use
    // the configured default) from any value we could invent for it.
    if (value == null) continue;
    url.searchParams.set(key, String(value));
  }
  // Stable key order, so two requests that differ only in how the caller spelled
  // the params share one cache entry instead of two.
  url.searchParams.sort();
  return url.toString();
}

async function get<T>(
  path: string,
  params: Record<string, QueryValue>,
  revalidate: number,
): Promise<T> {
  const url = buildUrl(path, params);

  const response = await fetch(url, {
    // `cache: "force-cache"` is explicit, and it has to be.
    //
    // In Next 16 fetch is uncached by default, and the default `auto no cache`
    // additionally opts OUT for any request discovered after a Request-time API
    // is used. Every question page reads `searchParams` to drive its filter bar,
    // which is exactly that -- so revalidate alone would leave these fetches
    // uncached and every filter change would pay a cold start, and on Q2, 163
    // MiB of BigQuery. The pair is what buys the caching the cost model assumes.
    cache: "force-cache",
    next: { revalidate },
    headers: { accept: "application/json" },
    // No AbortSignal: passing one opts the request out of Next's per-render
    // memoization, and the ~25 s worst case here is a cold start that ISR pays
    // once. The platform's function timeout is the real bound.
  });

  if (!response.ok) {
    throw new SecopApiError(response.status, await readDetail(response), url);
  }

  return (await response.json()) as T;
}

/** FastAPI errors are `{"detail": ...}`; Cloud Run's own 5xx are HTML. */
async function readDetail(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === "object" && "detail" in body) {
      const { detail } = body as { detail: unknown };
      return typeof detail === "string" ? detail : JSON.stringify(detail);
    }
  } catch {
    // Not JSON. The status code is the whole signal in that case.
  }
  return null;
}

// --- endpoints -------------------------------------------------------------

/**
 * Health and row counts.
 *
 * Answers 503 when the API's startup load failed, so this throws rather than
 * returning a degraded body. Callers that want to render the degraded state --
 * the overview page -- should catch and check isDegraded().
 */
export function getHealth(): Promise<HealthResponse> {
  return get<HealthResponse>("/health", {}, REVALIDATE.health);
}

/** Q1 -- direct contracting rate by entity, by count and by value. */
export function getContratacionDirecta(
  params: ContratacionDirectaParams = {},
): Promise<ContratacionDirectaResponse> {
  return get<ContratacionDirectaResponse>(
    "/entidades/contratacion-directa",
    { ...params },
    REVALIDATE.rankings,
  );
}

/** Q3 -- Nov-Dec share of the year. `anio` is required by the API. */
export function getCierreAnual(
  params: CierreAnualParams,
): Promise<CierreAnualResponse> {
  return get<CierreAnualResponse>(
    "/entidades/cierre-anual",
    { ...params },
    REVALIDATE.rankings,
  );
}

/**
 * Q4 -- reporting coverage and median execution.
 *
 * EjecucionParams has no `anio` field, which is the point: the API answers 400
 * for it because medians do not roll up, and a parameter that cannot be typed
 * cannot be sent by accident.
 */
export function getEjecucion(
  params: EjecucionParams = {},
): Promise<EjecucionResponse> {
  return get<EjecucionResponse>(
    "/entidades/ejecucion",
    { ...params },
    REVALIDATE.rankings,
  );
}

/**
 * Q2 -- supplier concentration for one entity in one year.
 *
 * The only call that reaches the fact table. Every one of these is ~163 MiB of
 * the 50 GiB daily budget, so the ISR cache is not an optimisation here.
 */
export function getProveedores(
  entidadSk: string,
  params: ProveedoresParams,
): Promise<ProveedoresResponse> {
  return get<ProveedoresResponse>(
    `/entidades/${encodeURIComponent(entidadSk)}/proveedores`,
    { ...params },
    REVALIDATE.drilldown,
  );
}
