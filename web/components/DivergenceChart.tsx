import Link from "next/link";

import type { ContratacionDirectaEntidad } from "@/lib/api/types";
import { formatCount, formatPercent, isReported } from "@/lib/format";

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
 */
export function DivergenceChart({
  filas,
  raiseThresholdHref,
  raiseThresholdTo,
}: {
  filas: readonly ContratacionDirectaEntidad[];
  /** Where the "raise the minimum" suggestion points. */
  raiseThresholdHref: string;
  raiseThresholdTo: number;
}) {
  const plottable = filas
    .map((fila, index) => ({ fila, rank: index + 1 }))
    .filter(
      ({ fila }) =>
        isReported(fila.tasa_contratos) && isReported(fila.tasa_valor),
    );
  const omitted = filas.length - plottable.length;

  const gutter = 20;
  const plotWidth = 208;
  const rowHeight = 15;
  const top = 16;
  const height = top + plottable.length * rowHeight + 6;
  const x = (rate: number) => gutter + Math.max(0, Math.min(1, rate)) * plotWidth;

  return (
    <div className="px-5 py-4">
      {plottable.length === 0 ? (
        <p className="text-caption text-muted">
          Nothing to plot: no entity in this ranking reported both rates.
        </p>
      ) : (
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${gutter + plotWidth + 4} ${height}`}
          className="w-full"
        >
          {[0, 0.5, 1].map((tick) => (
            <g key={tick}>
              <line
                x1={x(tick)}
                y1={top - 6}
                x2={x(tick)}
                y2={height - 4}
                stroke="var(--color-hairline)"
                strokeWidth="1"
              />
              <text
                x={x(tick)}
                y={top - 9}
                textAnchor="middle"
                fontSize="7"
                fill="var(--color-muted)"
              >
                {tick * 100}%
              </text>
            </g>
          ))}

          {plottable.map(({ fila, rank }, index) => {
            const y = top + index * rowHeight + rowHeight / 2;
            const byCount = x(fila.tasa_contratos as number);
            const byValue = x(fila.tasa_valor as number);
            return (
              <g key={fila.entidad_sk}>
                <text
                  x={gutter - 6}
                  y={y + 2.5}
                  textAnchor="end"
                  fontSize="7"
                  fill="var(--color-muted)"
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
                />
                <circle cx={byCount} cy={y} r="3" fill="var(--color-brand-300)" />
                <circle cx={byValue} cy={y} r="3" fill="var(--color-brand-700)" />
              </g>
            );
          })}
        </svg>
      )}

      <dl className="mt-4 space-y-2 text-caption">
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 shrink-0 rounded-full bg-brand-300"
          />
          <dt className="text-muted">By contract count</dt>
        </div>
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 shrink-0 rounded-full bg-brand-700"
          />
          <dt className="text-muted">By value</dt>
        </div>
      </dl>

      <p className="mt-3 border-t border-hairline pt-3 text-caption text-muted">
        Numbers match the rank column in the table. A long connector is an
        entity whose two rates disagree.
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

      {/*
        Measured on 2024: at the API's default minimum of 50 contracts, the top
        25 by value AND the top 25 by count are both flat -- max gap 0,0 points.
        At 200 the widest gap is 25 points; at 1.000 it is 49,5. The lever is
        the threshold, not the ordering, because an entity with just enough
        contracts to qualify tends to have all of them direct and sits at 100 %
        on both measures. Saying so beats leaving a reader to conclude the two
        rates never disagree.
      */}
      <p className="mt-3 text-caption text-muted">
        Small entities sit at 100 % on both measures — every contract they sign
        is direct — so at a low minimum contract count every connector is a
        point.{" "}
        <Link href={raiseThresholdHref} className="text-brand-700 underline">
          Raise the minimum to {formatCount(raiseThresholdTo)} contracts
        </Link>{" "}
        to see where the two rates come apart.
      </p>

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
  const widest = filas
    .filter(
      (fila) => isReported(fila.tasa_contratos) && isReported(fila.tasa_valor),
    )
    .map((fila) => ({
      fila,
      gap: Math.abs(
        (fila.tasa_valor as number) - (fila.tasa_contratos as number),
      ),
    }))
    .sort((a, b) => b.gap - a.gap)[0];

  if (!widest) return null;

  return (
    <p className="sr-only">
      Chart comparing each entity&apos;s direct-contracting rate by contract
      count against its rate by value. Every figure is in the table that
      follows. The widest divergence in this ranking is{" "}
      {widest.fila.nombre_entidad_display ?? widest.fila.entidad_sk}, at{" "}
      {formatPercent(widest.fila.tasa_contratos)} by count against{" "}
      {formatPercent(widest.fila.tasa_valor)} by value.
    </p>
  );
}
