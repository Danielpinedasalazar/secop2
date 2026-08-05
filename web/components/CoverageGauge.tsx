import { HATCH_FILL, HatchPatternDefs } from "@/components/HatchPattern";
import { formatCount, formatPercent } from "@/lib/format";

/**
 * One entity's reporting coverage, as a bar.
 *
 * The filled part is the share of finished contracts that record any payment;
 * the hatched remainder is the share that record none. The remainder is hatched
 * rather than left empty because an empty track reads as "the bar stops here",
 * and what it actually means is "we do not know about this part" -- the same
 * distinction the null median carries, drawn the same way.
 *
 * aria-hidden: the percentage and the counts are rendered as text next to it,
 * so announcing the bar as well would repeat the row.
 */
export function CoverageBar({ cobertura }: { cobertura: number }) {
  const width = 96;
  const height = 8;
  const filled = Math.max(0, Math.min(1, cobertura)) * width;

  return (
    <svg
      aria-hidden="true"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="inline-block align-middle"
    >
      <HatchPatternDefs />
      <rect width={width} height={height} rx={4} fill={HATCH_FILL} />
      <rect width={filled} height={height} rx={4} fill="var(--color-brand-500)" />
    </svg>
  );
}

/**
 * The page-level gauge: what Q4 covers, and where it has nothing to say.
 *
 * Two questions a ranking cannot answer about itself. How much of the country
 * is even in this mart -- 3,497 entities of 5,611, because the rest have no
 * finished contract matching `scope.definicion`. And of those in it, how many
 * have no median at all, because no finished contract of theirs records a
 * payment.
 *
 * The second bar is the argument of the whole page in one shape: nearly a
 * quarter of the entities in scope cannot be ranked by execution, and they are
 * absent from the table above rather than at the bottom of it.
 *
 * The SVG is aria-hidden and the same numbers appear as a definition list
 * below. That is the accessible pattern for a chart whose data is small and
 * exact: rather than describing the picture, give the figures it was drawn
 * from, once, in a form both a screen reader and a sighted reader can use.
 */
export function UniverseGauge({
  entidadesEnAlcance,
  entidadesEnDim,
  coberturaDelUniverso,
  entidadesSinPagoReportado,
}: {
  entidadesEnAlcance: number;
  entidadesEnDim: number;
  coberturaDelUniverso: number | null;
  entidadesSinPagoReportado: number;
}) {
  const conMediana = entidadesEnAlcance - entidadesSinPagoReportado;
  const shareEnAlcance =
    entidadesEnDim > 0 ? entidadesEnAlcance / entidadesEnDim : 0;
  const shareSinPago =
    entidadesEnAlcance > 0 ? entidadesSinPagoReportado / entidadesEnAlcance : 0;

  return (
    <div className="px-5 py-4">
      <svg
        aria-hidden="true"
        viewBox="0 0 240 74"
        className="w-full"
        preserveAspectRatio="none"
        role="presentation"
      >
        <HatchPatternDefs />

        {/* In the mart, against every entity in dim_entidad. */}
        <rect
          y="4"
          width="240"
          height="14"
          rx="4"
          fill="var(--color-hairline)"
        />
        <rect
          y="4"
          width={240 * shareEnAlcance}
          height="14"
          rx="4"
          fill="var(--color-brand-700)"
        />

        {/* Within the mart: has a median, or reports no payment at all. */}
        <rect
          y="48"
          width="240"
          height="14"
          rx="4"
          fill="var(--color-brand-300)"
        />
        <rect
          x={240 * (1 - shareSinPago)}
          y="48"
          width={240 * shareSinPago}
          height="14"
          rx="4"
          fill={HATCH_FILL}
        />
      </svg>

      <dl className="mt-4 space-y-3 text-caption">
        <div>
          <dt className="text-muted">In the execution mart</dt>
          <dd className="tnum text-ink">
            <span className="font-semibold">
              {formatCount(entidadesEnAlcance)}
            </span>{" "}
            of {formatCount(entidadesEnDim)} entities —{" "}
            {formatPercent(coberturaDelUniverso)} of the universe. The rest have
            no finished contract matching the definition above.
          </dd>
        </div>
        <div>
          <dt className="text-muted">
            Of those, entities with no payment reported
          </dt>
          <dd className="tnum text-ink">
            <span className="font-semibold">
              {formatCount(entidadesSinPagoReportado)}
            </span>{" "}
            have no median at all; {formatCount(conMediana)} do. Counted across
            the whole mart, not just the rows ranked here.
          </dd>
        </div>
      </dl>
    </div>
  );
}
