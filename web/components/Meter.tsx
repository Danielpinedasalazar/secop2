import { HATCH_FILL, HatchPatternDefs } from "@/components/HatchPattern";

/**
 * The one bar in this system.
 *
 * Four components drew their own: RateBar at 76×8, ShareBar at 88×8,
 * ShareVsNational at 88×10, CoverageBar at 96×8. Four widths, chosen
 * separately, sitting in adjacent columns of the same table -- so a reader
 * comparing a coverage bar against a rate bar was comparing two different
 * scales, and a full bar in one column was 20px longer than a full bar in the
 * next. That is not a style inconsistency, it is a misread waiting to happen.
 *
 * One geometry, one radius, one place to change them.
 */
export const METER = {
  width: 88,
  /**
   * 10, not 8. The baseline tick on Q3 is 2px of flag yellow over a 4px dark
   * rule, and at 8px tall that rule loses to the bar's own rounded corner at
   * the extremes of the axis. Every bar shares the taller box so the columns
   * still line up.
   */
  height: 10,
  radius: 4,
} as const;

/** Clamp to the axis. A rate above 1 is a data fault, not a longer bar. */
function clamp(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function Meter({
  value,
  tone = "primary",
  remainder = "empty",
  fill = "solid",
  tick = null,
}: {
  /** 0–1, or null for not reported. */
  value: number | null;
  /** Two tones so Q1's count rate and value rate stay distinguishable. */
  tone?: "primary" | "secondary" | "mid";
  /**
   * What the unfilled part of the track means.
   *
   * `empty` is the default: the bar simply stops there. `unreported` hatches
   * it, for Q4's coverage, where the remainder is not "the rest of the bar"
   * but the share of finished contracts that record no payment at all -- a
   * measured absence, drawn the way every other absence here is drawn.
   */
  remainder?: "empty" | "unreported";
  /** `hatched` marks the unknown supplier: a real subtotal, not a counterparty. */
  fill?: "solid" | "hatched";
  /** A reference marker on the same axis. Q3's national baseline. */
  tick?: number | null;
}) {
  const { width, height, radius } = METER;
  const reported = value !== null && Number.isFinite(value);

  const TONE = {
    primary: "var(--color-brand-700)",
    secondary: "var(--color-brand-300)",
    mid: "var(--color-brand-500)",
  } as const;

  return (
    <svg
      aria-hidden="true"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="inline-block shrink-0 align-middle"
    >
      <HatchPatternDefs />

      {/*
        The track. Hatched when the value itself is missing -- an empty track
        reads as "this bar is short", and a null rate is not a low rate -- and
        also when the remainder is the unreported quantity.
      */}
      <rect
        width={width}
        height={height}
        rx={radius}
        fill={
          !reported || remainder === "unreported"
            ? HATCH_FILL
            : "var(--color-hairline)"
        }
      />

      {reported ? (
        <rect
          width={clamp(value) * width}
          height={height}
          rx={radius}
          fill={fill === "hatched" ? HATCH_FILL : TONE[tone]}
        />
      ) : null}

      {/*
        The baseline tick: one of the three permitted uses of flag yellow. Drawn
        as a dark rule with the yellow on top, because #FCD116 against the grey
        track is well under the 3:1 WCAG asks of a non-text indicator -- the
        darker outline is what actually makes it visible.
      */}
      {tick !== null && Number.isFinite(tick) ? (
        <>
          <rect
            x={Math.min(width - 4, Math.max(0, clamp(tick) * width - 2))}
            width={4}
            height={height}
            fill="var(--color-accent-fg)"
          />
          <rect
            x={Math.min(width - 2, Math.max(1, clamp(tick) * width - 1))}
            width={2}
            height={height}
            fill="var(--color-accent)"
          />
        </>
      ) : null}
    </svg>
  );
}

/**
 * A meter and its figure, right-aligned, as it appears in a table cell.
 *
 * The pairing was repeated verbatim in four components down to the `gap-2`.
 */
export function MeterCell({
  children,
  ...meter
}: React.ComponentProps<typeof Meter> & { children: React.ReactNode }) {
  return (
    <span className="flex items-center justify-end gap-2.5">
      <Meter {...meter} />
      {children}
    </span>
  );
}
