import { NotReported } from "@/components/NotReported";
import { Td } from "@/components/Table";
import {
  formatCount,
  formatCurrencyCompact,
  formatCurrencyExact,
  isReported,
} from "@/lib/format";

/**
 * A money total and the count of contracts that reported no value.
 *
 * Both required, for the same reason the API pairs them on every model that
 * carries a `valor_*`: SUM() skips NULLs silently, so a small total and a
 * mostly-unreported total are the same number on screen. 40,990 contracts
 * nationally have a nulled value. Without the second figure there is no way to
 * tell an entity that spent little from one that did not say what it spent.
 */
export interface ValorMedida {
  valor_total: number | null;
  contratos_sin_valor: number;
}

function SinValorNote({
  contratosSinValor,
}: {
  contratosSinValor: number;
}) {
  if (contratosSinValor === 0) {
    // Still stated. "All contracts reported a value" is a fact about the total
    // that the reader would otherwise have to assume, and the assumption is
    // wrong often enough to matter.
    return (
      <span className="block text-caption text-muted">
        all contracts report a value
      </span>
    );
  }

  return (
    <span className="block text-caption text-muted">
      <span
        aria-hidden="true"
        className="hatch mr-1.5 inline-block h-2.5 w-3.5 rounded-swatch border border-hairline align-middle"
      />
      {formatCount(contratosSinValor)} report no value
    </span>
  );
}

/** The compact total, the exact value in `title`, and the caveat beneath. */
export function Valor({ medida }: { medida: ValorMedida }) {
  return (
    <>
      {isReported(medida.valor_total) ? (
        <span
          className="font-medium text-ink"
          title={formatCurrencyExact(medida.valor_total)}
        >
          {formatCurrencyCompact(medida.valor_total)}
        </span>
      ) : (
        <NotReported label="No value reported" />
      )}
      <SinValorNote contratosSinValor={medida.contratos_sin_valor} />
    </>
  );
}

/** Table-cell form. Same rule, same props, aligned digits. */
export function ValorCell({ medida }: { medida: ValorMedida }) {
  return (
    <Td align="right" numeric>
      <Valor medida={medida} />
    </Td>
  );
}
