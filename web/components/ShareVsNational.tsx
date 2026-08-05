import { HATCH_FILL, HatchPatternDefs } from "@/components/HatchPattern";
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
 * accent. It is drawn as a dark rule with the yellow on top of it: #FCD116
 * against the grey track is well under the 3:1 that WCAG asks of a non-text
 * indicator, so the darker outline is what actually makes it visible.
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
  const width = 88;
  const height = 10;
  const tick = isReported(nacional) ? Math.max(0, Math.min(1, nacional)) : null;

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
          fill={isReported(share) ? "var(--color-hairline)" : HATCH_FILL}
        />
        {isReported(share) ? (
          <rect
            width={Math.max(0, Math.min(1, share)) * width}
            height={height}
            rx={4}
            fill="var(--color-brand-700)"
          />
        ) : null}
        {tick !== null ? (
          <>
            <rect
              x={Math.min(width - 4, Math.max(0, tick * width - 2))}
              width={4}
              height={height}
              fill="var(--color-accent-fg)"
            />
            <rect
              x={Math.min(width - 2, Math.max(1, tick * width - 1))}
              width={2}
              height={height}
              fill="var(--color-accent)"
            />
          </>
        ) : null}
      </svg>

      {isReported(share) ? (
        <span
          className="font-medium text-ink"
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
    </span>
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
    <span className="mt-0.5 flex items-center justify-end gap-1.5 font-normal normal-case">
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
