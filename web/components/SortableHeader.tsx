import Link from "next/link";
import type { ReactNode } from "react";

import { Th } from "@/components/Table";
import { buildQuery, type SearchParams } from "@/lib/search-params";

/**
 * A column header that re-orders the ranking through the API.
 *
 * Sorting is a query parameter, not a client-side array sort, and that is a
 * correctness requirement rather than a preference: the API returns the top N
 * of the *whole* set under the ordering asked for. Re-sorting the 25 rows
 * already on screen would silently answer a different question -- "the top 25
 * by coverage, re-ranked by median" is not "the top 25 by median".
 *
 * There is no ascending option because the API has none: it sorts descending
 * with nulls last, always. So this selects the ordering column; it does not
 * toggle a direction, and it does not pretend to.
 */
export function SortableHeader<T extends string>({
  label,
  value,
  current,
  params,
  pathname,
  align = "right",
  hint,
  children,
}: {
  label: string;
  value: T;
  current: T;
  params: SearchParams;
  pathname: string;
  align?: "left" | "right";
  hint?: string;
  /**
   * Rendered under the link, outside it. Q3 puts the national baseline here so
   * the figure every cell in the column is measured against is stated in words
   * at the top of it -- the yellow tick on each bar is a graphic, and colour or
   * position is never the only carrier of a number.
   */
  children?: ReactNode;
}) {
  const active = current === value;

  return (
    <Th align={align} aria-sort={active ? "descending" : "none"}>
      <Link
        href={`${pathname}${buildQuery(params, { order_by: value })}`}
        title={hint}
        className={`inline-flex items-center gap-1 rounded-sm hover:text-brand-700 ${
          active ? "text-brand-700" : "text-muted"
        }`}
      >
        {label}
        <span aria-hidden="true" className={active ? "" : "opacity-30"}>
          ↓
        </span>
        {active ? <span className="sr-only">(sorted, highest first)</span> : null}
      </Link>
      {children}
    </Th>
  );
}
