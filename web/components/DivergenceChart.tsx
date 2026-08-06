import type { ContratacionDirectaEntidad } from "@/lib/api/types";
import { entityName } from "@/lib/entity";
import { formatCount, formatPercent, isReported } from "@/lib/format";

/**
 * The entity whose two rates disagree most, and by how much.
 *
 * One implementation for the three things that need it: the stat beside the
 * plot, the screen-reader description, and the page's decision about whether
 * to offer the threshold control. They were drifting apart -- the description
 * sorted a mapped copy while the page ran its own max() loop.
 */
function widestRow(filas: readonly ContratacionDirectaEntidad[]) {
  let best: { fila: ContratacionDirectaEntidad; gap: number } | null = null;
  for (const fila of filas) {
    if (!isReported(fila.tasa_contratos) || !isReported(fila.tasa_valor)) continue;
    const gap = Math.abs(fila.tasa_valor - fila.tasa_contratos);
    if (!best || gap > best.gap) best = { fila, gap };
  }
  return best;
}

/**
 * Q1's dual-rate comparison: count rate against value rate, one row per entity.
 *
 * The chart exists because the divergence is the finding. Two dots joined by a
 * line, on one shared 0–100 % axis: a short connector means the two rates agree
 * and the entity's story is simple, a long one means the share of contracts
 * awarded directly and the share of money awarded directly are telling opposite
 * stories, and only the table can say which way round.
 *
 * Rows are labelled by their rank in the table beside it rather than by name --
 * entity names run to 90 characters and would leave no room for the plot.
 *
 * Entities missing either rate are omitted and counted in the caption. Plotting
 * a null at zero would place "not reported" at a real position on the axis,
 * which is the one thing the hatch exists to prevent; and there is no honest
 * position for a dot whose value does not exist.
 *
 * ---
 *
 * The geometry is in CSS pixels, deliberately.
 *
 * This SVG used a 232-unit viewBox with `className="w-full"` and no cap, so its
 * rendered size was whatever the column happened to be. In the 1/4 column it
 * was meant for that is about right; when the page's `2xl:grid-cols-4` failed
 * to fire at 1440px it got the full width and rendered 1062 x 1817px -- a 4.6x
 * upscale, rank labels at 32px, and a chart taller than two screens that was
 * 37 % of the page. The breakpoint was the bug, but the unbounded viewBox is
 * what turned a layout mistake into an unreadable one.
 *
 * So: one user unit is one pixel at the design width, and `max-w` caps the
 * upscale at ~1.2x. A future layout change can no longer silently rescale the
 * type inside a drawing.
 */
const GUTTER = 24;
const PLOT = 206;
const WIDTH = GUTTER + PLOT + 6;
const ROW = 18;
const TOP = 26;

const TICKS = [0, 0.25, 0.5, 0.75, 1];
/** Only the ends and the middle get a number; the quarters are rules only. */
const LABELLED = new Set([0, 0.5, 1]);

export function DivergenceChart({
  filas,
}: {
  filas: readonly ContratacionDirectaEntidad[];
}) {
  const plottable = filas
    .map((fila, index) => ({ fila, rank: index + 1 }))
    .filter(
      ({ fila }) =>
        isReported(fila.tasa_contratos) && isReported(fila.tasa_valor),
    );
  const omitted = filas.length - plottable.length;
  const widest = widestRow(filas);

  const height = TOP + plottable.length * ROW + 8;
  const x = (rate: number) => GUTTER + Math.max(0, Math.min(1, rate)) * PLOT;

  /*
    Laid out on the card's width, not the viewport's.

    This card is a quarter-width column above 1400px and the full width of the
    page below it, and those want different arrangements -- stacked when narrow,
    chart beside its legend when wide. A media query cannot express that,
    because the same card is narrow at 1500px and wide at 1300px. A container
    query is the thing that actually matches the condition, and it costs no
    JavaScript.
  */
  return (
    <div className="px-5 py-5 @lg:flex @lg:items-start @lg:gap-8 sm:px-6">
      <div className="@lg:shrink-0">
      {plottable.length === 0 ? (
        <p className="text-caption text-muted">
          Nothing to plot: no entity in this ranking reported both rates.
        </p>
      ) : (
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${WIDTH} ${height}`}
          className="w-full max-w-[280px]"
        >
          {TICKS.map((tick) => (
            <g key={tick}>
              <line
                x1={x(tick)}
                y1={TOP - 8}
                x2={x(tick)}
                y2={height - 6}
                stroke="var(--color-hairline)"
                strokeWidth="1"
              />
              {LABELLED.has(tick) ? (
                <text
                  x={x(tick)}
                  y={TOP - 13}
                  textAnchor={tick === 0 ? "start" : tick === 1 ? "end" : "middle"}
                  fontSize="9"
                  fontWeight="500"
                  fill="var(--color-muted)"
                >
                  {tick * 100}%
                </text>
              ) : null}
            </g>
          ))}

          {plottable.map(({ fila, rank }, index) => {
            const y = TOP + index * ROW + ROW / 2;
            const byCount = x(fila.tasa_contratos as number);
            const byValue = x(fila.tasa_valor as number);
            return (
              <g key={fila.entidad_sk}>
                <text
                  x={GUTTER - 8}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="9"
                  fill="var(--color-muted)"
                  className="tnum"
                >
                  {rank}
                </text>
                <line
                  x1={byCount}
                  y1={y}
                  x2={byValue}
                  y2={y}
                  stroke="var(--color-brand-300)"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
                {/*
                  Open ring against filled disc, not two blues. Colour was the
                  only thing separating the two series, and brand-300 against
                  brand-700 collapses to one grey under most forms of colour
                  vision deficiency -- on a chart whose entire subject is the
                  distance between the two.
                */}
                <circle
                  cx={byCount}
                  cy={y}
                  r="3.25"
                  fill="var(--color-surface)"
                  stroke="var(--color-brand-500)"
                  strokeWidth="1.75"
                />
                <circle cx={byValue} cy={y} r="3.25" fill="var(--color-brand-700)" />
              </g>
            );
          })}
        </svg>
      )}

      </div>

      <div className="min-w-0 @lg:flex-1">
      <dl className="mt-5 flex flex-wrap gap-x-5 gap-y-2 border-t border-hairline pt-4 text-caption @lg:mt-0 @lg:border-t-0 @lg:pt-0">
        <div className="flex items-center gap-2">
          <svg aria-hidden="true" width="11" height="11" viewBox="0 0 11 11">
            <circle
              cx="5.5"
              cy="5.5"
              r="4"
              fill="var(--color-surface)"
              stroke="var(--color-brand-500)"
              strokeWidth="2"
            />
          </svg>
          <dt className="text-muted">By contract count</dt>
        </div>
        <div className="flex items-center gap-2">
          <svg aria-hidden="true" width="11" height="11" viewBox="0 0 11 11">
            <circle cx="5.5" cy="5.5" r="4.5" fill="var(--color-brand-700)" />
          </svg>
          <dt className="text-muted">By value</dt>
        </div>
      </dl>

      {/*
        The chart's headline, in words.

        Two jobs. It fills the column beside the plot, which is 620px of white
        in a full-width card and was the same dead space the page header had.
        And it restates the finding as text: position and colour are never the
        only carrier of a number here, and the widest divergence is the one
        value a reader would otherwise have to measure off the axis by eye.
      */}
      {widest ? (
        <div className="mt-4 rounded-control border border-hairline bg-page px-4 py-3 @lg:mt-4">
          <p className="text-eyebrow font-semibold uppercase text-muted">
            Widest divergence
          </p>
          <p
            lang="es"
            className="mt-1.5 text-body font-medium text-ink"
            title={entityName(widest.fila)}
          >
            {entityName(widest.fila)}
          </p>
          <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-caption">
            <div className="flex items-baseline gap-1.5">
              <dt className="text-muted">By count</dt>
              <dd className="tnum font-semibold text-ink">
                {formatPercent(widest.fila.tasa_contratos)}
              </dd>
            </div>
            <div className="flex items-baseline gap-1.5">
              <dt className="text-muted">By value</dt>
              <dd className="tnum font-semibold text-ink">
                {formatPercent(widest.fila.tasa_valor)}
              </dd>
            </div>
            <div className="flex items-baseline gap-1.5">
              <dt className="text-muted">Gap</dt>
              <dd className="tnum font-semibold text-brand-700">
                {formatPercent(widest.gap)}
              </dd>
            </div>
          </dl>
        </div>
      ) : null}

      <p className="mt-3 text-caption text-muted">
        Numbers match the rank column in the table. A long connector is an entity
        whose two rates disagree.
        {omitted > 0 ? (
          <>
            {" "}
            <span className="text-muted-strong">
              {formatCount(omitted)}{" "}
              {omitted === 1 ? "entity is" : "entities are"} not plotted
            </span>{" "}
            — one of the two rates was not reported, and there is no honest
            position on this axis for a value that does not exist.
          </>
        ) : null}
      </p>
      </div>
    </div>
  );
}

/**
 * The accessible alternative to the chart above.
 *
 * The ranked table already carries every number the chart is drawn from, so
 * this is a pointer to it rather than a second copy: duplicating 25 rows in a
 * visually hidden table would double the screen-reader length of the page to
 * repeat what the next heading contains.
 */
export function DivergenceChartDescription({
  filas,
}: {
  filas: readonly ContratacionDirectaEntidad[];
}) {
  const widest = widestRow(filas);
  if (!widest) return null;

  return (
    <p className="sr-only">
      Chart comparing each entity&apos;s direct-contracting rate by contract
      count against its rate by value, on a shared axis from 0 to 100 per cent.
      Every figure is in the table that follows. The widest divergence in this
      ranking is {entityName(widest.fila)}, at{" "}
      {formatPercent(widest.fila.tasa_contratos)} by count against{" "}
      {formatPercent(widest.fila.tasa_valor)} by value.
    </p>
  );
}

/**
 * How far apart the two rates get anywhere in this ranking.
 *
 * Exported because the page uses it to decide whether to offer the threshold
 * control: below ten points the dumbbells are dots and the chart has nothing
 * to show, which is a fact about the query rather than about the data.
 */
export function widestDivergence(
  filas: readonly ContratacionDirectaEntidad[],
): number {
  return widestRow(filas)?.gap ?? 0;
}
