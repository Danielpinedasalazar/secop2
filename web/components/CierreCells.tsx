import { NotReported } from "@/components/NotReported";
import { ShareVsNational } from "@/components/ShareVsNational";
import { Td } from "@/components/Table";
import {
  formatCount,
  formatCurrencyCompact,
  formatCurrencyExact,
  isReported,
} from "@/lib/format";

/**
 * An entity's Nov–Dec concentration, with the national baseline it has to be
 * read against. Both shares and both baselines required.
 *
 * The rule this type enforces: an entity's Q3 share never appears without the
 * national share for the same year. It is not a nicety. Nationally in 2024,
 * 11,65 % of contracts but 28,25 % of value were signed in those two months --
 * so an entity at 28 % by value is exactly average, and an entity at 28 % by
 * count is more than double the norm. The same number, opposite readings, and
 * nothing on the row tells you which without the baseline beside it.
 *
 * The baselines are scoped to the requested year and never pooled, because a
 * year that has not reached November has a structurally zero numerator against
 * a full year-to-date denominator.
 */
export interface CierreMedida {
  contratos_nov_dic: number;
  contratos_anio: number;
  share_contratos: number | null;
  valor_nov_dic: number | null;
  valor_anio: number | null;
  share_valor: number | null;
  contratos_sin_valor: number;
}

export interface BaselineNacional {
  share_nacional_contratos: number | null;
  share_nacional_valor: number | null;
}

export function CierreCells({
  medida,
  nacional,
}: {
  medida: CierreMedida;
  nacional: BaselineNacional;
}) {
  return (
    <>
      <Td align="right" numeric>
        <span className="font-medium text-ink">
          {formatCount(medida.contratos_nov_dic)}
        </span>
        <span className="block text-caption whitespace-nowrap text-muted">
          of {formatCount(medida.contratos_anio)}
        </span>
      </Td>

      <Td align="right" numeric>
        <ShareVsNational
          share={medida.share_contratos}
          nacional={nacional.share_nacional_contratos}
          label="share by contract count"
        />
      </Td>

      <Td align="right" numeric>
        {isReported(medida.valor_nov_dic) ? (
          <span
            className="font-medium text-ink"
            title={formatCurrencyExact(medida.valor_nov_dic)}
          >
            {formatCurrencyCompact(medida.valor_nov_dic)}
          </span>
        ) : (
          <NotReported label="No Nov–Dec value reported" />
        )}
        <span className="block text-caption whitespace-nowrap text-muted">
          {isReported(medida.valor_anio)
            ? `of ${formatCurrencyCompact(medida.valor_anio)}`
            : "of an unreported total"}
        </span>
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
        <ShareVsNational
          share={medida.share_valor}
          nacional={nacional.share_nacional_valor}
          label="share by value"
        />
      </Td>
    </>
  );
}
