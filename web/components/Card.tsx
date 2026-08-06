import type { ReactNode } from "react";

/**
 * Card padding, as tokens rather than per call site.
 *
 * The app had px-5, px-6, px-8, p-5 and p-8 all describing "the inside of a
 * card", so two cards side by side indented their content differently. One
 * horizontal value, stepping once at `sm`; `py` differs by role because a
 * header and a body genuinely want different vertical weight.
 */
export const CARD_X = "px-5 sm:px-6";
export const CARD_BAND = `${CARD_X} py-4`;
export const CARD_BODY = `${CARD_X} py-5`;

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
    <header
      className={`flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b border-hairline ${CARD_BAND}`}
    >
      <div className="min-w-0 max-w-prose">
        <h2 className="text-section font-semibold text-ink">{title}</h2>
        {description ? (
          <p className="mt-1.5 text-caption text-muted">{description}</p>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </header>
  );
}

/**
 * The bottom band of a card: provenance, a source link, a caveat.
 *
 * Five pages had spelled out `border-t border-hairline px-5 py-4 text-caption
 * text-muted` by hand.
 */
export function CardFooter({ children }: { children: ReactNode }) {
  return (
    <footer
      className={`border-t border-hairline text-caption text-muted ${CARD_BAND}`}
    >
      {children}
    </footer>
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
  size = "default",
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  /** `unreported` tints the card for a count that IS the missing data. */
  emphasis?: "default" | "unreported";
  /**
   * `word` for a metric slot holding a label rather than a figure -- Q1's
   * "Ranked by: Value". At the full metric size a word reads as a heading and
   * throws off the row; the page previously fixed that by passing a <span
   * className="text-section"> as the value, which put presentation in the
   * caller and made that one card two steps smaller than its neighbours.
   */
  size?: "default" | "word";
}) {
  const unreported = emphasis === "unreported";

  return (
    <div
      className={`flex min-w-0 flex-col rounded-card border border-hairline px-5 py-4 shadow-card ${
        unreported ? "bg-unreported-bg" : "bg-surface"
      }`}
    >
      {/*
        Secondary text steps one shade darker on the tinted variant: #64748B
        measures 4.34:1 against the unreported tint, which is under 4.5.
      */}
      <p
        className={`text-eyebrow font-semibold uppercase ${
          unreported ? "text-muted-strong" : "text-muted"
        }`}
      >
        {label}
      </p>
      <p
        className={`tnum mt-2.5 font-semibold text-ink ${
          size === "word" ? "text-metric-sm" : "text-metric"
        }`}
      >
        {value}
      </p>
      {detail ? (
        <p
          className={`mt-auto pt-1.5 text-caption ${
            unreported ? "text-muted-strong" : "text-muted"
          }`}
        >
          {detail}
        </p>
      ) : null}
    </div>
  );
}
