import type { ReactNode } from "react";

export function Card({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      // min-w-0 is load-bearing, not defensive. A grid or flex item defaults to
      // `min-width: auto`, which refuses to shrink below its content -- so a
      // card wrapping the 48rem table stays 48rem wide at 390px and the whole
      // page scrolls sideways instead of the table's own scroll container.
      className={`min-w-0 rounded-card border border-hairline bg-surface shadow-card ${className}`}
    >
      {children}
    </section>
  );
}

export function CardHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-hairline px-5 py-4">
      <div className="min-w-0">
        <h2 className="text-section font-semibold text-ink">{title}</h2>
        {description ? (
          <p className="mt-1 max-w-prose text-caption text-muted">{description}</p>
        ) : null}
      </div>
      {action}
    </header>
  );
}

/**
 * A headline number.
 *
 * `value` is a ReactNode rather than a number so that <NotReported /> can be
 * passed straight in. A `value: number | null` prop would push every caller
 * into deciding what null looks like, and they would not all decide the same.
 */
export function MetricCard({
  label,
  value,
  detail,
  emphasis = "default",
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  /** `unreported` tints the card for a count that IS the missing data. */
  emphasis?: "default" | "unreported";
}) {
  return (
    <div
      className={`rounded-card border px-5 py-4 shadow-card ${
        emphasis === "unreported"
          ? "border-hairline bg-unreported-bg"
          : "border-hairline bg-surface"
      }`}
    >
      {/*
        Secondary text steps one shade darker on the tinted variant: #64748B
        measures 4.34:1 against the unreported tint, which is under 4.5.
      */}
      <p
        className={`text-caption font-medium tracking-wide uppercase ${
          emphasis === "unreported" ? "text-muted-strong" : "text-muted"
        }`}
      >
        {label}
      </p>
      <p className="tnum mt-2 text-metric font-semibold text-ink">{value}</p>
      {detail ? (
        <p
          className={`mt-1 text-caption ${
            emphasis === "unreported" ? "text-muted-strong" : "text-muted"
          }`}
        >
          {detail}
        </p>
      ) : null}
    </div>
  );
}
