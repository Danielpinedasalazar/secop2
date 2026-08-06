import { MeterCell } from "@/components/Meter";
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
  return (
    <MeterCell value={share} tone="mid" fill={unknown ? "hatched" : "solid"}>
      {isReported(share) ? (
        <span className="tnum font-medium text-ink">{formatPercent(share)}</span>
      ) : (
        <NotReported />
      )}
    </MeterCell>
  );
}
