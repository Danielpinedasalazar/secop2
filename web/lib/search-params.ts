/**
 * Reading the URL as the page's state.
 *
 * Filters live in the query string rather than in React state, for two reasons
 * that matter here more than usual. The pages are Server Components, so the
 * filter values have to reach the server to be part of the fetch at all. And a
 * ranking with a threshold applied is a different claim from one without --
 * being able to send someone the URL and have them see the same ranking is the
 * difference between a chart and a citation.
 */

export type SearchParams = Record<string, string | string[] | undefined>;

/**
 * A single value, with empty treated as absent.
 *
 * The filter bar is a plain GET form, so an unselected `<select>` submits
 * `?departamento=` rather than omitting the key. Sent through as an empty
 * string it would filter the API's `departamento == ""` and return nothing --
 * a blank ranking for what the user read as "all departments".
 */
export function readString(
  params: SearchParams,
  key: string,
): string | undefined {
  const raw = params[key];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value === undefined || value.trim() === "" ? undefined : value;
}

/** A positive integer, or undefined. Garbage falls back rather than throwing. */
export function readPositiveInt(
  params: SearchParams,
  key: string,
): number | undefined {
  const value = readString(params, key);
  if (value === undefined) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

/**
 * One of a fixed set, or undefined.
 *
 * The enum values reach the API as `order_by`, which rejects anything outside
 * its Literal with a 422. Validating here turns a hand-edited URL into the
 * default ordering instead of an error page.
 */
export function readEnum<const T extends readonly string[]>(
  params: SearchParams,
  key: string,
  allowed: T,
): T[number] | undefined {
  const value = readString(params, key);
  return value !== undefined && allowed.includes(value)
    ? (value as T[number])
    : undefined;
}

/** The current query string with some keys replaced. Empty values drop out. */
export function buildQuery(
  params: SearchParams,
  patch: Record<string, string | number | undefined>,
): string {
  const next = new URLSearchParams();

  for (const [key, raw] of Object.entries(params)) {
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (value !== undefined && value !== "") next.set(key, value);
  }

  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === "") next.delete(key);
    else next.set(key, String(value));
  }

  next.sort();
  const query = next.toString();
  return query ? `?${query}` : "";
}
