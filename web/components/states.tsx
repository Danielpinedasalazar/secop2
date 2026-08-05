import Link from "next/link";

import { Card } from "@/components/Card";
import { formatCount } from "@/lib/format";

/**
 * The API's startup load failed, or Cloud Run has no healthy instance.
 *
 * Says what is wrong rather than showing an empty ranking. An empty ranking
 * looks like an answer -- the same reason deps.py raises 503 instead of serving
 * a store it does not have.
 */
export function DegradedState({ detail }: { detail?: string | null }) {
  return (
    <Card className="p-8">
      <h2 className="text-section font-semibold text-ink">
        The data is not available right now
      </h2>
      <p className="mt-2 max-w-prose text-body text-muted">
        The API is reachable but reports itself as degraded: its startup load of
        the marts did not complete, so it is refusing to serve rankings rather
        than serving empty ones. This usually clears on the next container
        start.
      </p>
      {detail ? (
        <p
          lang="es"
          className="mt-4 rounded-control border border-hairline bg-page px-3 py-2 text-caption text-muted"
        >
          {detail}
        </p>
      ) : null}
      <p className="mt-4 text-caption text-muted">
        Status endpoint:{" "}
        <a
          className="text-brand-700 underline"
          href="https://secop-api-ukfgdstu2q-uc.a.run.app/health"
          rel="noreferrer noopener"
          target="_blank"
        >
          /health
        </a>
      </p>
    </Card>
  );
}

/**
 * The query succeeded and returned nothing.
 *
 * Never a blank table. An empty `resultados` on these endpoints has exactly one
 * cause -- the minimum-count threshold excluded every entity in scope -- and
 * the numbers that prove it are in the same `scope` object, so the empty state
 * can name them instead of leaving the reader to guess.
 */
export function EmptyState({
  threshold,
  thresholdLabel,
  evaluated,
  excluded,
  resetHref,
}: {
  threshold: number;
  thresholdLabel: string;
  evaluated: number;
  excluded: number;
  resetHref: string;
}) {
  return (
    <div className="px-6 py-12 text-center">
      <h2 className="text-section font-semibold text-ink">
        No entity clears this threshold
      </h2>
      <p className="mx-auto mt-2 max-w-prose text-body text-muted">
        {thresholdLabel} is set to{" "}
        <span className="tnum font-semibold text-ink">
          {formatCount(threshold)}
        </span>
        . That excluded{" "}
        <span className="tnum font-semibold text-ink">
          {formatCount(excluded)}
        </span>{" "}
        of the{" "}
        <span className="tnum font-semibold text-ink">
          {formatCount(evaluated)}
        </span>{" "}
        entities evaluated — all of them. Lower it, or clear the department and
        order filters.
      </p>
      <Link
        href={resetHref}
        className="mt-5 inline-block rounded-control bg-brand-700 px-4 py-2 text-body font-medium text-white hover:bg-brand-800"
      >
        Reset filters
      </Link>
    </div>
  );
}
