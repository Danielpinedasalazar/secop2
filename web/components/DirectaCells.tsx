import { NotReported } from "@/components/NotReported";
import { RateBar } from "@/components/RateBar";
import { Td } from "@/components/Table";
import {
  formatCount,
  formatCurrencyCompact,
  formatCurrencyExact,
  isReported,
} from "@/lib/format";

/**
 * The two direct-contracting rates, and the numerators and denominators both
 * are taken from. All six required.
 *
 * Publishing one rate without the other is the failure this type prevents. The
 * two answer different questions and routinely disagree: an entity can award
 * 90 % of its contracts directly while only 1 % of its money goes that way, or
 * the reverse, and those are opposite stories about the same entity. A
 * component that could render `tasa_valor` alone would let a page tell half of
 * one.
 *
 * The counts travel with the rates for the same reason Q4's denominator does --
 * 3 of 3 contracts awarded directly is 100 % and means nothing.
 */
export interface DirectaMedida {
  contratos_directa: number;
  contratos_total: number;
  tasa_contratos: number | null;
  valor_directa: number | null;
  valor_total: number | null;
  tasa_valor: number | null;
  contratos_sin_valor: number;
}

export function DirectaCells({ medida }: { medida: DirectaMedida }) {
  return (
    <>
      <Td align="right" numeric>
        <span className="font-medium text-ink">
          {formatCount(medida.contratos_directa)}
        </span>
        <span className="block text-caption whitespace-nowrap text-muted">
          of {formatCount(medida.contratos_total)}
        </span>
      </Td>

      <Td align="right" numeric>
        <RateBar rate={medida.tasa_contratos} tone="secondary" />
      </Td>

      <Td align="right" numeric>
        {isReported(medida.valor_directa) ? (
          <span
            className="font-medium text-ink"
            title={formatCurrencyExact(medida.valor_directa)}
          >
            {formatCurrencyCompact(medida.valor_directa)}
          </span>
        ) : (
          <NotReported label="No direct value reported" />
        )}
        <span className="block text-caption whitespace-nowrap text-muted">
          {isReported(medida.valor_total)
            ? `of ${formatCurrencyCompact(medida.valor_total)}`
            : "of an unreported total"}
        </span>
        {/*
          contratos_sin_valor travels with the totals, always. SUM() skips
          NULLs, so without it a small total and a mostly-unreported total look
          identical -- and here it also explains a value rate that disagrees
          with the count rate for a reason that is not policy.
        */}
        {medida.contratos_sin_valor > 0 ? (
          <span className="block text-caption whitespace-nowrap text-muted">
            <span
              aria-hidden="true"
              className="hatch mr-1 inline-block h-2.5 w-3 rounded-swatch border border-hairline align-middle"
            />
            {formatCount(medida.contratos_sin_valor)} without value
          </span>
        ) : null}
      </Td>

      <Td align="right" numeric>
        <RateBar rate={medida.tasa_valor} tone="primary" />
      </Td>
    </>
  );
}
