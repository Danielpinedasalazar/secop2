/**
 * Number, currency, percentage and date formatting for es-CO.
 *
 * Every function here takes `number | null | undefined` and returns a string.
 * That signature is the point: the API publishes null for "not reported", and
 * the difference between that and zero is the thing this whole project exists
 * to preserve. A formatter typed `(n: number) => string` pushes the caller
 * towards `?? 0` at the call site, which is where the error actually happens.
 *
 * Nothing here ever returns "0" or "NaN" for an absent value. It returns
 * NOT_REPORTED, and <NotReported /> renders that marker with the hatch fill.
 */

/**
 * The marker for an unreported value. Em dash, not "N/A" or "-": it reads as a
 * gap rather than as an abbreviation, and it is visually distinct from a minus
 * sign at table density.
 */
export const NOT_REPORTED = "—";

/**
 * Bogotá, pinned rather than left to the runtime.
 *
 * Two reasons. The data is Colombian public procurement, so a "loaded at" is
 * only meaningful in the frame the pipeline runs in. And formatting happens in
 * Server Components on Vercel (UTC), so an unpinned zone would render one date
 * on the server and, if the value ever reached a Client Component, another in
 * the browser -- a hydration mismatch that only appears near midnight.
 */
const TIME_ZONE = "America/Bogota";

const LOCALE = "es-CO";

/**
 * Non-breaking space, between a number and its unit.
 *
 * "$1,50 B" wrapping to put the B on the next line is a real failure at 390px
 * in a table cell, and a scale suffix orphaned from its mantissa is worse than
 * an ugly column.
 */
const NBSP = "\u00A0";

/**
 * A reported number, or not.
 *
 * Non-finite values are treated as unreported. The API converts NaN to null at
 * the Pydantic boundary (store.registros), so this should never fire against
 * the live service -- it is here so that a malformed payload degrades to "not
 * reported" instead of printing "NaN" into a ranking.
 */
export function isReported(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

// --- counts ----------------------------------------------------------------

const countFormatter = new Intl.NumberFormat(LOCALE, {
  maximumFractionDigits: 0,
});

/** Integer with es-CO grouping: 5.485.670 */
export function formatCount(value: number | null | undefined): string {
  if (!isReported(value)) return NOT_REPORTED;
  return countFormatter.format(value);
}

// --- currency --------------------------------------------------------------

/**
 * Colombian long scale. `M` is 10^6 and `B` is 10^12 (billón), with 10^9
 * spelled "mil M" rather than given a letter of its own.
 *
 * Hand-rolled instead of Intl's `notation: "compact"`, which is inconsistent
 * for es-CO at 10^9: 4_623_781_606 formats as "4623,78 M" while
 * 972_027_205_599 formats as "972,03 mil M". Two adjacent rows of the same
 * table would use different scales.
 */
const TIERS = [
  { min: 1e12, divisor: 1e12, suffix: "B" },
  { min: 1e9, divisor: 1e9, suffix: "mil M" },
  { min: 1e6, divisor: 1e6, suffix: "M" },
] as const;

const mantissaFormatter = new Intl.NumberFormat(LOCALE, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Compact pesos: $1,50 B · $363,95 M · $250.000
 *
 * Callers must pair this with the exact value in a `title` attribute --
 * formatCurrencyExact() -- because two entities that differ by 40 billion
 * pesos can both compact to "$1,50 B".
 */
export function formatCurrencyCompact(value: number | null | undefined): string {
  if (!isReported(value)) return NOT_REPORTED;

  const magnitude = Math.abs(value);
  const sign = value < 0 ? "-" : "";

  let index = TIERS.findIndex((tier) => magnitude >= tier.min);
  if (index === -1) return `${sign}$${countFormatter.format(magnitude)}`;

  // Promote at the boundary: 999_999_999_999 rounds to 1.000,00 in the 10^9
  // tier, which reads as a thousand billion. It is one billón.
  if (index > 0 && Math.round((magnitude / TIERS[index]!.divisor) * 100) >= 100_000) {
    index -= 1;
  }

  const tier = TIERS[index]!;
  return `${sign}$${mantissaFormatter.format(magnitude / tier.divisor)}${NBSP}${tier.suffix}`;
}

const exactFormatter = new Intl.NumberFormat(LOCALE, {
  style: "currency",
  currency: "COP",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** Full pesos for tooltips and title attributes: $ 1.503.430.149.950 COP */
export function formatCurrencyExact(value: number | null | undefined): string {
  if (!isReported(value)) return "Not reported";
  return `${exactFormatter.format(value)} COP`;
}

// --- percentages -----------------------------------------------------------

const percentFormatter = new Intl.NumberFormat(LOCALE, {
  style: "percent",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/**
 * A ratio (0..1 as the API publishes it) as a percentage: 28,2 %
 *
 * `style: "percent"` rather than a manual `value * 100`, so the scaling and the
 * rounding happen in one step inside ICU. The separator is inserted through
 * formatToParts because es-CO emits "28,2%" closed up, and a non-breaking space
 * before the sign is the Spanish typographic convention.
 */
export function formatPercent(value: number | null | undefined): string {
  if (!isReported(value)) return NOT_REPORTED;
  return percentFormatter
    .formatToParts(value)
    .map((part) => (part.type === "percentSign" ? `${NBSP}%` : part.value))
    .join("");
}

// --- bytes -----------------------------------------------------------------

const BYTE_TIERS = [
  { min: 2 ** 30, divisor: 2 ** 30, suffix: "GiB" },
  { min: 2 ** 20, divisor: 2 ** 20, suffix: "MiB" },
  { min: 2 ** 10, divisor: 2 ** 10, suffix: "KiB" },
] as const;

const bytesFormatter = new Intl.NumberFormat(LOCALE, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/**
 * Binary units, for Q2's `scope.bytes_facturados`: 161,0 MiB
 *
 * Binary because that is what BigQuery bills in and what the API's own
 * measurements are recorded in; showing 177,0 MB next to a 384 MiB ceiling
 * would make the two incomparable.
 */
export function formatBytes(value: number | null | undefined): string {
  if (!isReported(value)) return NOT_REPORTED;

  const tier = BYTE_TIERS.find((candidate) => Math.abs(value) >= candidate.min);
  if (!tier) return `${countFormatter.format(value)}${NBSP}B`;
  return `${bytesFormatter.format(value / tier.divisor)}${NBSP}${tier.suffix}`;
}

// --- dates -----------------------------------------------------------------

function toDate(value: string | Date | null | undefined): Date | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * The epoch sentinel the API returns for `loaded_at` when its startup load
 * failed (main.py serves 503 with datetime.fromtimestamp(0)).
 *
 * Rendering it would put "1/01/1970" under a freshness label. Callers should
 * branch on `status` first; this is the backstop for when they do not.
 */
const EPOCH_SENTINEL_MS = 0;

// `medium` rather than `short`: es-CO short is "5/08/26", and a two-digit year
// on a data-freshness stamp is the one place it can actually mislead.
const dateFormatter = new Intl.DateTimeFormat(LOCALE, {
  dateStyle: "medium",
  timeZone: TIME_ZONE,
});

const dateTimeFormatter = new Intl.DateTimeFormat(LOCALE, {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: TIME_ZONE,
});

/** es-CO date, in Bogotá time: 5/08/2026 */
export function formatDate(value: string | Date | null | undefined): string {
  const date = toDate(value);
  if (!date || date.getTime() === EPOCH_SENTINEL_MS) return NOT_REPORTED;
  return dateFormatter.format(date);
}

/** es-CO date and short time, in Bogotá time: 5/08/2026, 11:32 a. m. */
export function formatDateTime(value: string | Date | null | undefined): string {
  const date = toDate(value);
  if (!date || date.getTime() === EPOCH_SENTINEL_MS) return NOT_REPORTED;
  return dateTimeFormatter.format(date);
}
