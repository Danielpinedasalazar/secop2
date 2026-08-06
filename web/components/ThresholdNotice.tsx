import Link from "next/link";

import { buttonClass } from "@/components/Button";
import { CARD_X } from "@/components/Card";
import { formatCount, formatPercent } from "@/lib/format";

/**
 * The minimum-contract threshold, offered where its effect is visible.
 *
 * Q1's default view is saturated: at the API's minimum of 50 contracts every
 * row of the top 25 reads 100,0 % on both rates, because an entity with just
 * enough contracts to qualify tends to have all of them direct. The ranking is
 * correct and it is also the least informative view of this data -- the page's
 * whole argument is that the two rates diverge, and at the default they never
 * appear to.
 *
 * The lever was already here, as a sentence in the chart's footnote below the
 * fold. That is the wrong place for the one control that makes the page make
 * its point: a reader who never scrolled past the table left believing the two
 * rates always agree.
 *
 * So it sits directly above the ranking it changes, and only when the ranking
 * is actually saturated -- once the rates separate, the notice has nothing to
 * say and does not appear. Nothing here changes what the API is asked for by
 * default; it makes the existing parameter visible at the moment it matters.
 */
export function ThresholdNotice({
  widest,
  raiseTo,
  href,
  currentMinimum,
}: {
  /** The widest gap between the two rates anywhere in the current ranking. */
  widest: number;
  raiseTo: number;
  href: string;
  currentMinimum: number;
}) {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-hairline bg-brand-50 py-3.5 ${CARD_X}`}
    >
      <p className="max-w-prose text-caption text-brand-900">
        <span className="font-semibold">
          Both rates agree on every entity in this ranking.
        </span>{" "}
        At a minimum of {formatCount(currentMinimum)} contracts the widest gap
        here is{" "}
        <span className="tnum font-semibold">{formatPercent(widest)}</span> —
        small entities award all of their few contracts directly, so they
        saturate the top of both rankings and the two rates cannot separate.
        This page is about where they come apart.
      </p>
      <Link
        href={href}
        className={`${buttonClass({ variant: "secondary", size: "sm" })} shrink-0`}
      >
        Raise the minimum to {formatCount(raiseTo)}
      </Link>
    </div>
  );
}
