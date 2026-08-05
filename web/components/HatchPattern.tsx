/**
 * The SVG half of the "not reported" token.
 *
 * The CSS half is `.hatch` in globals.css. They are two implementations of one
 * thing because a repeating-linear-gradient cannot fill an SVG rect and a
 * <pattern> cannot fill a div -- so the geometry is duplicated here on purpose
 * and has to be changed in both places at once: 45 degrees, 2px stroke on a 6px
 * repeat, #94A3B8 on #F1F5F9.
 */
export const HATCH_PATTERN_ID = "hatch-unreported";

/** Use as a `fill` on any SVG shape standing for an unreported quantity. */
export const HATCH_FILL = `url(#${HATCH_PATTERN_ID})`;

/**
 * Emit once per SVG document that needs the fill.
 *
 * A pattern id is global to the page, so repeating this inside several charts
 * on one page is harmless -- the last definition wins and they are identical.
 */
export function HatchPatternDefs() {
  return (
    <defs>
      <pattern
        id={HATCH_PATTERN_ID}
        width="6"
        height="6"
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(45)"
      >
        <rect width="6" height="6" fill="var(--color-unreported-bg)" />
        <line
          x1="0"
          y1="0"
          x2="0"
          y2="6"
          stroke="var(--color-unreported)"
          strokeWidth="2"
        />
      </pattern>
    </defs>
  );
}
