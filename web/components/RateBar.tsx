import { MeterCell } from "@/components/Meter";
import { NotReported } from "@/components/NotReported";
import { formatPercent, isReported } from "@/lib/format";

/**
 * A 0–100 % rate as a bar, with the figure beside it.
 *
 * The track is hatched rather than empty when the rate is null, for the same
 * reason the coverage bar is: an empty track reads as "this bar is short", and
 * a null rate is not a low rate. That rule now lives in <Meter />.
 */
export function RateBar({
  rate,
  tone = "primary",
}: {
  rate: number | null;
  /** Two tones so Q1's count rate and value rate are distinguishable. */
  tone?: "primary" | "secondary";
}) {
  return (
    <MeterCell value={rate} tone={tone}>
      {isReported(rate) ? (
        <span className="tnum font-medium text-ink">{formatPercent(rate)}</span>
      ) : (
        <NotReported />
      )}
    </MeterCell>
  );
}
