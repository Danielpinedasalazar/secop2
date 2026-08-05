"use client";

/**
 * Faults on the drill-down.
 *
 * This route can fail in a way the rankings cannot: the BigQuery job itself can
 * be rejected, most plausibly by `maximum_bytes_billed` (384 MiB) or by the
 * per-user daily quota (50 GiB, roughly 314 of these queries). Both are
 * deliberate ceilings rather than defects, so the copy says so instead of
 * suggesting the site is broken.
 */
export default function ErrorState({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="rounded-card border border-hairline bg-surface p-8 shadow-card">
      <h1 className="text-section font-semibold text-ink">
        This drill-down could not be loaded
      </h1>
      <p className="mt-2 max-w-prose text-body text-muted">
        Unlike the rankings, this page runs a live BigQuery query — about 163
        MiB per call against a 50 GiB daily budget. A failure here is usually the
        first request to a scaled-to-zero container, and retrying clears it. If
        it persists, the day&apos;s query budget may be spent.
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
