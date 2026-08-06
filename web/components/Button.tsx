/**
 * Button styling, as a class function rather than a component.
 *
 * The same primary button existed in five files -- FilterBar's Apply,
 * EmptyState's reset, RankingError's retry, not-found's home link, and the
 * entity error boundary -- as the identical eleven-utility string, copied. Any
 * change to the primary action meant finding all five.
 *
 * A function and not a polymorphic <Button as={...}>: three of those five are
 * <Link>, one is a submit and one carries an onClick, so a component would have
 * to forward every prop of three different elements to save one className. This
 * keeps the styling in one place and lets each call site stay the element it
 * actually is, which is also what keeps the markup semantic.
 */
const BASE =
  "inline-flex items-center justify-center gap-1.5 rounded-control text-body font-medium transition-colors focus-visible:outline-2";

const VARIANT = {
  /** The one action on the screen that submits or recovers. */
  primary: "bg-brand-700 text-white hover:bg-brand-800",
  /**
   * Equal weight, lower emphasis. For an action offered beside a primary one,
   * where an underlined text link would read as navigation rather than as a
   * control -- the threshold suggestion on Q1 is the case this exists for.
   */
  secondary:
    "border border-hairline bg-surface text-ink hover:border-brand-300 hover:bg-brand-50",
  /** Navigation that happens to sit in a row of controls. Reset. */
  quiet: "text-muted underline underline-offset-2 hover:text-ink",
} as const;

const SIZE = {
  md: "px-4 py-2",
  sm: "px-3 py-1.5 text-caption",
} as const;

export function buttonClass({
  variant = "primary",
  size = "md",
}: {
  variant?: keyof typeof VARIANT;
  size?: keyof typeof SIZE;
} = {}): string {
  // `quiet` takes no padding: it is type in a flex row, and box padding would
  // push it out of alignment with the button beside it.
  const padding = variant === "quiet" ? "" : SIZE[size];
  return `${BASE} ${VARIANT[variant]} ${padding}`.trim();
}

/**
 * One item in a segmented control.
 *
 * Two callers: the unknown-supplier include/exclude pair and the year selector
 * on the drill-down. Both are navigations styled as a toggle -- the state is a
 * query parameter, so the control is a link, and it works with no JavaScript
 * like the rest of the filtering here.
 */
export function segmentClass(active: boolean): string {
  return `rounded-chip px-3 py-1.5 text-caption font-medium transition-colors ${
    active ? "bg-brand-700 text-white" : "text-muted hover:bg-brand-50 hover:text-ink"
  }`;
}
