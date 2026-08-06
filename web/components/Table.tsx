import type { ReactNode } from "react";

/**
 * The horizontal scroll container for a wide table.
 *
 * `tabIndex={0}` with a role and a label is the part that is easy to miss: a
 * region that scrolls only by mouse wheel or trackpad is unreachable for anyone
 * navigating by keyboard, and this table is wider than 390px by a lot. Making
 * it focusable gives it arrow-key scrolling; the label is what a screen reader
 * announces on entering it.
 *
 * The page body never scrolls sideways -- only this box does.
 *
 * No sticky column header, and it is a constraint rather than an omission:
 * `overflow-x: auto` computes `overflow-y` to `auto` too, which makes this div
 * the nearest scroll container in both axes. A sticky <thead> would then pin to
 * the top of a container that is exactly as tall as its own table, so it would
 * never move. Making it work means giving up this scroll box, and the scroll
 * box is what keeps 390px usable.
 */
export function TableScroll({
  children,
  label,
}: {
  children: ReactNode;
  label: string;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className="overflow-x-auto focus-visible:outline-2"
    >
      {children}
    </div>
  );
}

export function Table({ children }: { children: ReactNode }) {
  // 48rem is the width below which the columns start truncating into
  // uselessness, so it is where the scroll container takes over.
  return (
    <table className="w-full min-w-[48rem] border-collapse">{children}</table>
  );
}

/**
 * A body row.
 *
 * Every page had spelled out `hover:bg-brand-50`, and none of them had a focus
 * state -- so tabbing through a ranking by entity link moved an invisible
 * cursor down a table of near-identical rows. `focus-within` gives the row the
 * same tint the mouse gets, which is the whole affordance keyboard users were
 * missing.
 */
export function Tr({
  children,
  variant = "default",
}: {
  children: ReactNode;
  /** `muted` marks a row that is a disclosure rather than a ranked entry. */
  variant?: "default" | "muted";
}) {
  return (
    <tr
      className={`transition-colors ${
        variant === "muted"
          ? "bg-unreported-bg"
          : "hover:bg-brand-50 focus-within:bg-brand-50"
      }`}
    >
      {children}
    </tr>
  );
}

export function Th({
  children,
  align = "left",
  className = "",
  scope = "col",
  ...rest
}: {
  children: ReactNode;
  align?: "left" | "right";
  className?: string;
  scope?: "col" | "row";
} & React.ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      scope={scope}
      // Uppercase eyebrow rather than sentence-case caption. The header band
      // and the first data row were both 12px muted text, so the boundary
      // between the label and the data was carried by the hairline alone.
      className={`border-b border-hairline bg-page px-4 py-3 align-bottom text-eyebrow font-semibold uppercase text-muted ${
        align === "right" ? "text-right" : "text-left"
      } ${className}`}
      {...rest}
    >
      {children}
    </th>
  );
}

export function Td({
  children,
  align = "left",
  numeric = false,
  className = "",
  ...rest
}: {
  children: ReactNode;
  align?: "left" | "right";
  /** Applies tabular figures. Every cell holding digits should set this. */
  numeric?: boolean;
  className?: string;
} & React.TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      // align-top, not the browser default of middle. Cells in these tables
      // hold one, two or three lines -- a figure, its denominator, and
      // sometimes a "without value" caveat -- and middle alignment centres each
      // cell independently, so the primary figures of one row sit at three
      // different heights. Top alignment puts every column's first line on one
      // baseline, which is the line a reader actually scans across.
      className={`border-b border-hairline px-4 py-3.5 align-top text-body text-ink ${
        align === "right" ? "text-right" : "text-left"
      } ${numeric ? "tnum" : ""} ${className}`}
      {...rest}
    >
      {children}
    </td>
  );
}
