function Block({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-md bg-hairline ${className}`} />;
}

/**
 * Skeleton matching the ranking layout, not a spinner.
 *
 * A cold Cloud Run container takes ~25 s to load the marts, so this is a state
 * a real visitor will see. Matching the shape means the page does not jump when
 * the data lands, and the sr-only heading gives a screen reader the page's
 * subject while the numbers are still missing.
 */
export function RankingSkeleton({ label }: { label: string }) {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="sr-only">{label}</span>

      <Block className="mb-6 h-44 rounded-card" />
      <Block className="mb-6 h-28 rounded-card" />

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Block key={index} className="h-[7.5rem] rounded-card" />
        ))}
      </div>

      <Block className="mb-6 h-32 rounded-card" />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-4">
        <Block className="h-[32rem] rounded-card xl:col-span-3" />
        <Block className="h-[32rem] rounded-card" />
      </div>
    </div>
  );
}
