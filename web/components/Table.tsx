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
  return <table className="w-full min-w-[48rem] border-collapse">{children}</table>;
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
      className={`border-b border-hairline bg-page px-4 py-2.5 text-caption font-semibold text-muted ${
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
      className={`border-b border-hairline px-4 py-3 text-body text-ink ${
        align === "right" ? "text-right" : "text-left"
      } ${numeric ? "tnum" : ""} ${className}`}
      {...rest}
    >
      {children}
    </td>
  );
}
