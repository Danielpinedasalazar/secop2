import Link from "next/link";

import type { ProveedoresConcentracion } from "@/lib/api/types";
import { formatCount, formatCurrencyCompact, formatCurrencyExact } from "@/lib/format";
import { buildQuery, type SearchParams } from "@/lib/search-params";

/**
 * The unknown supplier, disclosed.
 *
 * `dim_proveedor` carries one fixed member for contracts whose supplier ID was
 * a placeholder sentinel -- 15,487 contracts nationally. It is not detectable
 * as a NULL, because the dbt macro coalesces onto it, so it would otherwise sit
 * in a ranked list looking like a real counterparty. In the 2024 drill-down for
 * the largest entity it ranked 8th by value with a 2.2 % share.
 *
 * Three rules, all visible here rather than implied:
 *   - it stays in every denominator, so removing it would inflate the share of
 *     every real supplier
 *   - it is excluded from the ranked list by default
 *   - it is never hidden: these totals are shown whether it is listed or not
 */
export function UnknownSupplierNote({
  concentracion,
  params,
  pathname,
}: {
  concentracion: ProveedoresConcentracion;
  params: SearchParams;
  pathname: string;
}) {
  const {
    contratos_desconocido,
    valor_desconocido,
    proveedor_desconocido_incluido,
  } = concentracion;

  if (contratos_desconocido === 0) {
    return (
      <p className="border-t border-hairline px-5 py-4 text-caption text-muted">
        No contract in this entity-year carries the placeholder supplier ID.
      </p>
    );
  }

  return (
    <div className="border-t border-hairline bg-unreported-bg px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-prose">
          <h3 className="flex items-center gap-2 text-body font-semibold text-ink">
            <span
              aria-hidden="true"
              className="hatch h-3.5 w-6 rounded-[3px] border border-hairline"
            />
            Unknown supplier
          </h3>
          <p className="mt-1.5 text-caption text-muted-strong">
            <span className="tnum font-semibold text-ink">
              {formatCount(contratos_desconocido)}
            </span>{" "}
            contracts, worth{" "}
            <span
              className="tnum font-semibold text-ink"
              title={formatCurrencyExact(valor_desconocido)}
            >
              {formatCurrencyCompact(valor_desconocido)}
            </span>
            , record a placeholder rather than a supplier ID. They stay in every
            denominator on this page — removing them would inflate every real
            supplier&apos;s share — and they are{" "}
            {proveedor_desconocido_incluido ? "listed below" : "kept out of the ranked list"}.
          </p>
        </div>

        {/*
          Two links rather than a checkbox: the state is a query parameter, so
          the control is a navigation, and it works without JavaScript like the
          rest of the filtering here.
        */}
        <div
          role="group"
          aria-label="Unknown supplier in the ranked list"
          className="flex shrink-0 rounded-control border border-hairline bg-surface p-1"
        >
          <Link
            href={`${pathname}${buildQuery(params, { incluir_desconocido: undefined })}`}
            aria-current={!proveedor_desconocido_incluido ? "true" : undefined}
            className={`rounded-[7px] px-3 py-1.5 text-caption ${
              proveedor_desconocido_incluido
                ? "text-muted hover:text-ink"
                : "bg-brand-700 font-medium text-white"
            }`}
          >
            Excluded
          </Link>
          <Link
            href={`${pathname}${buildQuery(params, { incluir_desconocido: "true" })}`}
            aria-current={proveedor_desconocido_incluido ? "true" : undefined}
            className={`rounded-[7px] px-3 py-1.5 text-caption ${
              proveedor_desconocido_incluido
                ? "bg-brand-700 font-medium text-white"
                : "text-muted hover:text-ink"
            }`}
          >
            Shown in list
          </Link>
        </div>
      </div>
    </div>
  );
}
