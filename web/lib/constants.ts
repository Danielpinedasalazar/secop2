/**
 * The year a drill-down link carries when the page it came from has no year.
 *
 * Q2 requires `anio` and the API refuses to default it, on the grounds that a
 * default returns one year to a caller who asked for everything without it
 * showing in the URL. That reasoning is right, and it is honoured rather than
 * worked around: this value is always written into the href
 * (`/entidad/[sk]?anio=2024`) and into the year selector on arrival, never
 * applied invisibly.
 *
 * 2024 rather than the current year: 2026 is partial, and 2025's national value
 * share reads 4.1% against 26-32% in 2022-24 -- late value reporting rather
 * than a real change (api/README.md). A drill-down defaulting to a year whose
 * values have not landed shows an entity spending almost nothing.
 *
 * Q4 is the page that needs this most: its mart has no year dimension at all,
 * so its rows carry no year to pass along.
 */
export const DEFAULT_DRILLDOWN_YEAR = 2024;

/** Where a Q1/Q3/Q4 row points. The year is always explicit in the URL. */
export function entityHref(
  entidadSk: string,
  anio: number = DEFAULT_DRILLDOWN_YEAR,
): string {
  return `/entidad/${entidadSk}?anio=${anio}`;
}

/** The API's own floor: `anio` is validated `ge=2015` on every endpoint. */
export const MIN_ANIO = 2015;

/**
 * Years offered in the drill-down selector.
 *
 * There is no endpoint that reports which years hold data, so the range is
 * derived rather than looked up: the API's lower bound, up to the current year.
 * Reading the clock makes this non-deterministic across a year boundary, which
 * is acceptable only because the route is already dynamic -- it is not baked
 * into a static page that would then be wrong every January.
 */
export function availableYears(): number[] {
  const latest = new Date().getFullYear();
  const years: number[] = [];
  for (let year = latest; year >= MIN_ANIO; year -= 1) years.push(year);
  return years;
}

/**
 * The fixed unknown member in dim_proveedor: md5('UNKNOWN_SUPPLIER').
 *
 * Hardcoded here because the API does not flag the row -- it discloses the
 * unknown member's totals in `concentracion` and, when asked, returns it in the
 * ranked list like any other supplier. Without the id there is no way to label
 * it once it appears in the table, and an unlabelled placeholder read as a real
 * supplier is the exact failure the disclosure exists to prevent.
 */
export const UNKNOWN_PROVEEDOR_SK = "cfede631d77795605037010264097e97";
