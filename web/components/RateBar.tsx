import { HATCH_FILL, HatchPatternDefs } from "@/components/HatchPattern";
import { NotReported } from "@/components/NotReported";
import { formatPercent, isReported } from "@/lib/format";

/**
 * A 0–100 % rate as a bar, with the figure beside it.
 *
 * The track is hatched rather than empty when the rate is null, for the same
 * reason the coverage bar is: an empty track reads as "this bar is short", and
 * a null rate is not a low rate.
 */
export function RateBar({
  rate,
  tone = "primary",
}: {
  rate: number | null;
  /** Two tones so Q1's count rate and value rate are distinguishable. */
  tone?: "primary" | "secondary";
}) {
  const width = 76;
  const height = 8;

  return (
    <span className="flex items-center justify-end gap-2">
      <svg
        aria-hidden="true"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="inline-block shrink-0 align-middle"
      >
        <HatchPatternDefs />
        <rect
          width={width}
          height={height}
          rx={4}
          fill={isReported(rate) ? "var(--color-hairline)" : HATCH_FILL}
        />
        {isReported(rate) ? (
          <rect
            width={Math.max(0, Math.min(1, rate)) * width}
            height={height}
            rx={4}
            fill={
              tone === "primary"
                ? "var(--color-brand-700)"
                : "var(--color-brand-300)"
            }
          />
        ) : null}
      </svg>
      {isReported(rate) ? (
        <span className="font-medium text-ink">{formatPercent(rate)}</span>
      ) : (
        <NotReported />
      )}
    </span>
  );
}
