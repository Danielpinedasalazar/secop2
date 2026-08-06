import { Block } from "@/components/Skeleton";

/**
 * Skeleton matching the ranking layout, not a spinner.
 *
 * A cold Cloud Run container takes ~25 s to load the marts, so this is a state
 * a real visitor will see. Matching the shape means the page does not jump when
 * the data lands, and the sr-only heading gives a screen reader the page's
 * subject while the numbers are still missing.
 *
 * Stacked, because the pages are: the table and its companion card no longer
 * sit in a 3:1 grid, and a skeleton that still promised one would move the
 * layout at exactly the moment the data arrived -- which is the jump it exists
 * to prevent.
 */
export function RankingSkeleton({ label }: { label: string }) {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="sr-only">{label}</span>

      <Block className="mb-6 h-44 rounded-card" />
      <Block className="mb-6 h-40 rounded-card" />

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Block key={index} className="h-[7.5rem] rounded-card" />
        ))}
      </div>

      <Block className="mb-6 h-28 rounded-card" />

      <div className="space-y-6">
        <Block className="h-[32rem] rounded-card" />
        <Block className="h-64 rounded-card" />
      </div>
    </div>
  );
}
