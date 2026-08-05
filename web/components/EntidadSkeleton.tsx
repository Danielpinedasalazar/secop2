function Block({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-md bg-hairline ${className}`} />;
}

/**
 * Shown while the live BigQuery query runs.
 *
 * This is the one page that can genuinely take ~25 s -- a cold container plus a
 * ~163 MiB scan -- so the skeleton is a state a real visitor will sit in rather
 * than a flash between renders.
 */
export function EntidadSkeleton() {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading this entity&apos;s suppliers…</span>

      <Block className="mb-6 h-48 rounded-card" />

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Block key={index} className="h-[7.5rem] rounded-card" />
        ))}
      </div>

      <Block className="h-[36rem] rounded-card" />
    </div>
  );
}
