import { HATCH_FILL, HatchPatternDefs } from "@/components/HatchPattern";
import { NotReported } from "@/components/NotReported";
import { formatPercent, isReported } from "@/lib/format";

/**
 * One supplier's share of the entity's total spending.
 *
 * The denominator is the entity total including the unknown member, which is
 * why a null share is drawn as a fully hatched track rather than as an empty
 * one: the supplier has a place in the denominator either way, and what is
 * missing is the numerator.
 */
export function ShareBar({
  share,
  /** Marks the unknown member, which is a disclosure and not a ranking entry. */
  unknown = false,
}: {
  share: number | null;
  unknown?: boolean;
}) {
  const width = 88;
  const height = 8;

  if (!isReported(share)) {
    return (
      <span className="flex items-center justify-end gap-2">
        <svg
          aria-hidden="true"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="inline-block align-middle"
        >
          <HatchPatternDefs />
          <rect width={width} height={height} rx={4} fill={HATCH_FILL} />
        </svg>
        <NotReported />
      </span>
    );
  }

  return (
    <span className="flex items-center justify-end gap-2">
      <svg
        aria-hidden="true"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="inline-block align-middle"
      >
        <HatchPatternDefs />
        <rect
          width={width}
          height={height}
          rx={4}
          fill="var(--color-hairline)"
        />
        <rect
          width={Math.max(0, Math.min(1, share)) * width}
          height={height}
          rx={4}
          fill={unknown ? HATCH_FILL : "var(--color-brand-500)"}
        />
      </svg>
      <span className="font-medium text-ink">{formatPercent(share)}</span>
    </span>
  );
}
