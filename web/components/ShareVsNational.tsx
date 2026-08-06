import { MeterCell } from "@/components/Meter";
import { NotReported } from "@/components/NotReported";
import { formatPercent, isReported } from "@/lib/format";

/**
 * An entity's Nov–Dec share, drawn against the national share for the same year.
 *
 * Both required. An entity share on its own is unreadable: 28 % of an entity's
 * value signed in two months sounds alarming until you know the national figure
 * for that year is 28,2 %, and 11 % sounds fine until you know the national
 * count share is 11,6 %. The props type is the enforcement -- there is no way
 * to render the entity's number without passing the thing it has to be read
 * against.
 *
 * The baseline is the yellow tick, one of the three permitted uses of the flag
 * accent. <Meter /> draws it as a dark rule with the yellow on top, because
 * #FCD116 against the grey track is well under the 3:1 that WCAG asks of a
 * non-text indicator.
 */
export function ShareVsNational({
  share,
  nacional,
  label,
}: {
  share: number | null;
  /** The observed national share for the same year. Nullable in the schema. */
  nacional: number | null;
  /** Named for the accessible description, e.g. "by value". */
  label: string;
}) {
  return (
    <MeterCell value={share} tone="primary" tick={nacional}>
      {isReported(share) ? (
        <span
          className="tnum font-medium text-ink"
          title={
            isReported(nacional)
              ? `National ${label} for this year: ${formatPercent(nacional)}`
              : `National ${label} for this year: not reported`
          }
        >
          {formatPercent(share)}
        </span>
      ) : (
        <NotReported />
      )}
    </MeterCell>
  );
}

/**
 * The national figure in words, for the column header.
 *
 * The tick above is a graphic; colour and position are never the only carrier,
 * so the same number appears as text at the top of the column it governs.
 */
export function NationalBaselineLabel({
  nacional,
}: {
  nacional: number | null;
}) {
  return (
    <span className="mt-1 flex items-center justify-end gap-1.5 text-caption font-normal tracking-normal normal-case text-muted">
      <span
        aria-hidden="true"
        className="inline-block h-2.5 w-1 rounded-[1px] bg-accent ring-1 ring-accent-fg"
      />
      <span className="tnum">
        national {isReported(nacional) ? formatPercent(nacional) : "not reported"}
      </span>
    </span>
  );
}
