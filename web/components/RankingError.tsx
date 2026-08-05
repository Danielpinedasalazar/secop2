"use client";

/**
 * Faults on a ranking page that are not the API reporting itself degraded.
 *
 * The 503 case is handled in each page, because it has a specific and honest
 * message: the data is unavailable, the site is not broken. Everything that
 * reaches an error boundary -- a network failure, a 5xx from Cloud Run, a
 * malformed payload -- is a genuine fault, and the useful affordance is a retry
 * rather than an explanation nobody can act on.
 *
 * Shared by all three ranking routes; each `error.tsx` is a two-line re-export,
 * because the file convention requires the component to live at the segment.
 */
export function RankingError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="rounded-card border border-hairline bg-surface p-8 shadow-card">
      <h1 className="text-section font-semibold text-ink">
        This ranking could not be loaded
      </h1>
      <p className="mt-2 max-w-prose text-body text-muted">
        The request to the SECOP API failed. If the container was scaled to
        zero, the first request can take around 25 seconds while it reloads the
        marts — retrying often clears it.
      </p>
      {error.digest ? (
        <p className="mt-4 text-caption text-muted">
          Reference: <span className="tnum">{error.digest}</span>
        </p>
      ) : null}
      <button
        type="button"
        onClick={reset}
        className="mt-5 rounded-control bg-brand-700 px-4 py-2 text-body font-medium text-white hover:bg-brand-800"
      >
        Try again
      </button>
    </div>
  );
}
