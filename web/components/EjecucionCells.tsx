import { CoverageBar } from "@/components/CoverageGauge";
import { NotReported } from "@/components/NotReported";
import { Td } from "@/components/Table";
import { formatCount, formatPercent, isReported } from "@/lib/format";

/**
 * A median, its coverage and its denominator. All four required.
 *
 * This is the frontend half of the rule schemas.py enforces on the API side,
 * where `contratos_finalizados` and `cobertura_reporte` are required fields on
 * the same Pydantic model as `ejecucion_mediana`, so a bare median raises at
 * construction. The same idea, expressed the way TypeScript can express it:
 * there is no component that renders the median alone, so rendering it alone is
 * not something a caller can do by forgetting something.
 *
 * Why it matters, in the live data: the top three entities by median all score
 * 1.00 while reporting payment on 96.4%, 70.4% and 37.6% of their finished
 * contracts. The third has a perfect execution rate over a third of its
 * contracts and nothing at all on the other two thirds. Shown as "1,00" in a
 * ranked column, it is indistinguishable from the first.
 */
export interface EjecucionMedida {
  contratos_finalizados: number;
  contratos_con_pago: number;
  cobertura_reporte: number;
  ejecucion_mediana: number | null;
}

/**
 * Three adjacent cells, emitted together.
 *
 * A fragment of <td>s rather than one compound cell so the digits stay in
 * aligned columns -- the whole reason for tabular figures -- while still being
 * impossible to render apart. Adjacency in the row is what makes them one
 * visual unit; the props type is what makes it structural.
 */
export function EjecucionCells({ medida }: { medida: EjecucionMedida }) {
  const {
    contratos_finalizados,
    contratos_con_pago,
    cobertura_reporte,
    ejecucion_mediana,
  } = medida;

  return (
    <>
      <Td align="right" numeric>
        <span className="font-medium text-ink">
          {formatCount(contratos_finalizados)}
        </span>
        <span
          className="block text-caption whitespace-nowrap text-muted"
          title={`${formatCount(contratos_con_pago)} of them record a payment`}
        >
          {formatCount(contratos_con_pago)} reported
        </span>
      </Td>

      <Td align="right" numeric>
        <span className="flex items-center justify-end gap-2">
          <CoverageBar cobertura={cobertura_reporte} />
          <span className="font-medium text-ink">
            {formatPercent(cobertura_reporte)}
          </span>
        </span>
      </Td>

      <Td align="right" numeric>
        {isReported(ejecucion_mediana) ? (
          <span
            className="text-body font-semibold text-ink"
            title={`Median over the ${formatCount(contratos_con_pago)} contracts that report a payment`}
          >
            {formatPercent(ejecucion_mediana)}
          </span>
        ) : (
          // Not a defect and not a zero. No finished contract of this entity
          // records any payment, so there is no subset to take a median over.
          // That is itself the finding -- 824 of 3,497 entities live.
          <NotReported label="No payment reported" />
        )}
      </Td>
    </>
  );
}
