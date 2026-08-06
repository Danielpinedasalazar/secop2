import { NOT_REPORTED } from "@/lib/format";

/**
 * The single rendering of an unreported value.
 *
 * Built once and imported everywhere -- every null number, every
 * `contratos_sin_valor` segment, the unknown supplier, the null median. If two
 * places rendered "missing" differently, a reader would have to learn which one
 * they were looking at, and the whole point is that a gap is instantly and
 * identically recognisable wherever it appears.
 *
 * Three carriers, deliberately redundant:
 *   - texture, the 45-degree hatch, which survives greyscale and colour vision
 *     deficiency where a grey fill alone would read as "a low value"
 *   - the em dash, for anyone scanning the column as text
 *   - an accessible name, for a screen reader, which never gets either of those
 */
export function NotReported({
  variant = "inline",
  label = "Not reported",
}: {
  /** `inline` sits in a table cell; `block` replaces a metric card value. */
  variant?: "inline" | "block";
  /**
   * Overridden where the reason is known and more useful than the generic
   * phrase -- Q4's null median is "No payment reported", which is a finding
   * rather than an absence.
   */
  label?: string;
}) {
  if (variant === "block") {
    return (
      <span className="inline-flex items-center gap-2" title={label}>
        <span
          aria-hidden="true"
          className="hatch h-7 w-14 rounded-swatch border border-hairline"
        />
        <span className="text-body text-muted">{label}</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5" title={label}>
      <span
        aria-hidden="true"
        className="hatch h-3.5 w-6 rounded-swatch border border-hairline"
      />
      {/*
        text-muted, not text-unreported. #94A3B8 is the token's colour and it is
        right for the hatch, but as type on white it measures 2.56:1 -- well
        under 4.5. The swatch beside it carries the colour identity; the dash
        only has to be readable.
      */}
      <span aria-hidden="true" className="text-muted">
        {NOT_REPORTED}
      </span>
      <span className="sr-only">{label}</span>
    </span>
  );
}
