import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { PageHeader } from "@/components/AppShell";
import { segmentClass } from "@/components/Button";
import { Card, CardFooter, CardHeader, MetricCard } from "@/components/Card";
import { EntidadSkeleton } from "@/components/EntidadSkeleton";
import { NotReported } from "@/components/NotReported";
import { ShareBar } from "@/components/ShareBar";
import { Table, TableScroll, Td, Th, Tr } from "@/components/Table";
import { UnknownSupplierNote } from "@/components/UnknownSupplier";
import { Valor, ValorCell } from "@/components/Valor";
import { DegradedState } from "@/components/states";
import {
  getProveedores,
  isDegraded,
  isEntidadSk,
  isNotFound,
  SecopApiError,
} from "@/lib/api/client";
import {
  availableYears,
  DEFAULT_DRILLDOWN_YEAR,
  MIN_ANIO,
  UNKNOWN_PROVEEDOR_SK,
} from "@/lib/constants";
import { entityName, entitySubtitle } from "@/lib/entity";
import { formatBytes, formatCount, formatPercent } from "@/lib/format";
import {
  buildQuery,
  readPositiveInt,
  readString,
  type SearchParams,
} from "@/lib/search-params";

export const metadata: Metadata = {
  title: "Supplier concentration",
};

/**
 * The Suspense boundary is here rather than in a `loading.tsx`, and the
 * difference is a status code.
 *
 * `loading.tsx` wraps the whole route segment, so the response begins streaming
 * -- headers flushed, 200 sent -- before this component runs. A later
 * notFound() can then only change the body: measured, `/entidad/zzzz` answered
 * 200 with not-found content. Moving the boundary inside means the malformed-key
 * check below runs before anything is written, and the same URL answers a real
 * 404.
 *
 * What this does not fix: a well-formed key that dim_entidad does not contain.
 * That is only discoverable from the API's own 404, which arrives inside the
 * boundary, so it renders the not-found page under a 200. Fixing it too would
 * mean giving up streaming on the one page where a ~25 s wait is plausible, and
 * a stale 32-hex link is far rarer than a cold start.
 */
export default async function EntidadPage({
  params,
  searchParams,
}: PageProps<"/entidad/[entidad_sk]">) {
  const { entidad_sk: entidadSk } = await params;
  const query = await searchParams;

  // Screened before the request, and before streaming. The API declares the
  // path param as 32 characters with no alphabet, so 32 non-hex characters
  // reach dim_entidad and come back 404 -- a round trip, and a possible ~25 s
  // cold start, to learn something the shape already told us.
  if (!isEntidadSk(entidadSk)) notFound();

  const years = availableYears();
  const requested = readPositiveInt(query, "anio");
  const anio =
    requested !== undefined && requested >= MIN_ANIO && requested <= years[0]!
      ? requested
      : DEFAULT_DRILLDOWN_YEAR;
  const top = readPositiveInt(query, "top");
  const incluirDesconocido = readString(query, "incluir_desconocido") === "true";

  const pathname = `/entidad/${entidadSk}`;

  return (
    // key: without it React keeps the resolved subtree mounted across a year
    // change and the skeleton never reappears, so a 25 s query looks like a
    // frozen page.
    <Suspense
      key={`${entidadSk}:${anio}:${top ?? ""}:${incluirDesconocido}`}
      fallback={<EntidadSkeleton />}
    >
      <EntidadDetail
        entidadSk={entidadSk}
        anio={anio}
        top={top}
        incluirDesconocido={incluirDesconocido}
        pathname={pathname}
        query={query}
        years={years}
      />
    </Suspense>
  );
}

async function EntidadDetail({
  entidadSk,
  anio,
  top,
  incluirDesconocido,
  pathname,
  query,
  years,
}: {
  entidadSk: string;
  anio: number;
  top: number | undefined;
  incluirDesconocido: boolean;
  pathname: string;
  query: SearchParams;
  years: number[];
}) {
  let data;
  try {
    data = await getProveedores(entidadSk, {
      anio,
      top,
      incluir_desconocido: incluirDesconocido,
    });
  } catch (error) {
    // 404 and 422 both mean "no such entity" to a reader; notFound() renders
    // app/not-found.tsx with the right status code rather than a 500.
    if (isNotFound(error)) notFound();
    if (isDegraded(error)) {
      return (
        <>
          <PageHeader title="Supplier concentration" lead={LEAD} />
          <DegradedState
            detail={error instanceof SecopApiError ? error.detail : undefined}
          />
        </>
      );
    }
    throw error;
  }

  const { entidad, scope, totales, concentracion, proveedores } = data;
  const subtitle = entitySubtitle(entidad);

  // The unknown member keeps its position by value -- it is a real subtotal of
  // the entity's spending -- but takes no rank number, so the identified
  // suppliers stay numbered 1, 2, 3. Numbering by array index instead would
  // skip whatever position the placeholder landed in, and a ranking that jumps
  // from 1 to 3 reads as a bug rather than as a deliberate exclusion.
  const filas = proveedores.map((proveedor, index) => {
    const unknown = proveedor.proveedor_sk === UNKNOWN_PROVEEDOR_SK;
    return {
      proveedor,
      unknown,
      // Counted rather than accumulated: a running counter mutated inside this
      // callback trips react-hooks/immutability, and the compiler is right that
      // a variable reassigned across a render closure is a hazard. The list is
      // capped at 50 by the API, so recounting the prefix costs nothing.
      rank: unknown
        ? null
        : proveedores
            .slice(0, index + 1)
            .filter((fila) => fila.proveedor_sk !== UNKNOWN_PROVEEDOR_SK).length,
    };
  });

  return (
    <>
      <PageHeader
        title={entityName(entidad)}
        lead={
          <>
            {subtitle ? (
              <span lang="es" className="block">
                {subtitle}
              </span>
            ) : null}
            {entidad.nit_entidad ? (
              <span className="tnum mt-1 block text-body">
                NIT {entidad.nit_entidad}
              </span>
            ) : null}
          </>
        }
        callout={
          <p>
            Who this entity&apos;s money went to in {scope.anio}, and how
            concentrated it was.{" "}
            <strong className="font-semibold">
              Concentration without size means nothing
            </strong>{" "}
            — a 100 % top-supplier share across two contracts is noise, so the
            contract and supplier counts sit beside every share below.
          </p>
        }
      >
        {/*
          The year selector, and the only place the drill-down year is chosen.
          The API refuses to default `anio` so that the year is always visible
          in the URL; the links here keep that true rather than routing around
          it. Q4 rows arrive with the site default because that mart has no year
          dimension at all.
        */}
        <nav
          aria-label="Year"
          className="mt-6 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-hairline pt-5"
        >
          <span className="text-eyebrow font-semibold uppercase text-muted">
            Year
          </span>
          {/*
            One segmented control rather than a row of loose pills. The state
            is a query parameter, so each item is a link and the whole thing
            works with no JavaScript -- the same pattern as the unknown-supplier
            toggle below, and now literally the same styling function.
          */}
          <span className="flex flex-wrap gap-0.5 rounded-control border border-hairline bg-surface p-1">
            {years.map((year) => (
              <Link
                key={year}
                href={`${pathname}${buildQuery(query, { anio: year })}`}
                aria-current={year === scope.anio ? "page" : undefined}
                className={`tnum ${segmentClass(year === scope.anio)}`}
              >
                {year}
              </Link>
            ))}
          </span>
        </nav>
      </PageHeader>

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Contracts"
          value={formatCount(totales.contratos)}
          detail={`signed between ${scope.desde} and ${scope.hasta}, exclusive`}
        />
        <MetricCard
          label="Total value"
          value={<Valor medida={totales} />}
        />
        <MetricCard
          label="Distinct suppliers"
          value={formatCount(totales.proveedores_distintos)}
          detail="from the live query, not summed from the modality mart"
        />
        <MetricCard
          label="Top supplier share"
          value={
            concentracion.share_top1 === null ? (
              <NotReported variant="block" />
            ) : (
              formatPercent(concentracion.share_top1)
            )
          }
          detail={
            concentracion.share_top5 === null
              ? "top five: not reported"
              : `top five together: ${formatPercent(concentracion.share_top5)}`
          }
        />
      </div>

      <Card>
        <CardHeader
          title={`Suppliers by value, ${scope.anio}`}
          description="Share is of the entity's total for the year, which always includes the unknown supplier — so the shares of the listed suppliers do not sum to 100 %."
        />

        {proveedores.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <h3 className="text-section font-semibold text-ink">
              No suppliers for this year
            </h3>
            <p className="mx-auto mt-2 max-w-prose text-body text-muted">
              This entity has no contracts signed in {scope.anio}. It may have
              been created later, renamed, or simply not contracted that year —
              try another year above.
            </p>
          </div>
        ) : (
          <TableScroll label={`Suppliers by value, ${scope.anio}`}>
            <Table>
              <thead>
                <tr>
                  <Th className="w-12">#</Th>
                  <Th>Supplier</Th>
                  <Th align="right">Contracts</Th>
                  <Th align="right">Value</Th>
                  <Th align="right">Share of entity total</Th>
                </tr>
              </thead>
              <tbody>
                {filas.map(({ proveedor, unknown, rank: posicion }) => {
                  return (
                    <Tr
                      key={proveedor.proveedor_sk}
                      variant={unknown ? "muted" : "default"}
                    >
                      <Td numeric className="text-muted">
                        {/*
                          The unknown member is never given a rank. It is a
                          subtotal of contracts with no identified supplier, and
                          numbering it would present a placeholder as the Nth
                          largest counterparty.
                        */}
                        {posicion === null ? (
                          <>
                            <span aria-hidden="true" className="text-muted">
                              —
                            </span>
                            <span className="sr-only">Not ranked</span>
                          </>
                        ) : (
                          posicion
                        )}
                      </Td>
                      <Td>
                        <span
                          lang="es"
                          className="block max-w-[20rem] truncate font-medium text-ink"
                          title={proveedor.proveedor_display ?? undefined}
                        >
                          {proveedor.proveedor_display ??
                            `Supplier ${proveedor.proveedor_sk.slice(0, 8)}…`}
                        </span>
                        <span className="tnum block text-caption text-muted">
                          {unknown
                            ? "placeholder supplier ID"
                            : proveedor.documento_proveedor
                              ? `Doc. ${proveedor.documento_proveedor}`
                              : "no document reported"}
                        </span>
                      </Td>
                      <Td align="right" numeric>
                        {formatCount(proveedor.contratos)}
                      </Td>
                      <ValorCell medida={proveedor} />
                      <Td align="right" numeric>
                        <ShareBar
                          share={proveedor.share_valor}
                          unknown={unknown}
                        />
                      </Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
          </TableScroll>
        )}

        <UnknownSupplierNote
          concentracion={concentracion}
          params={query}
          pathname={pathname}
        />

        {/*
          The measured cost of this one request. Shown because it is part of
          what the project demonstrates: this is the only endpoint that touches
          the fact table, and the figure comes from the job's own statistics
          rather than from an estimate. A BigQuery cache hit bills nothing.
        */}
        <CardFooter>
          {/*
            A cache hit reports bytes_facturados as 0, which is true -- nothing
            was billed -- but "scanned 0 B" reads as "did no work", and the work
            is the point. The two cases get different sentences rather than one
            sentence with a zero in it.
          */}
          {scope.cache_hit ? (
            <>
              BigQuery served this from its own result cache, so it billed
              nothing. An uncached run of the same query scans roughly 163 MiB.
            </>
          ) : (
            <>
              This query scanned{" "}
              <span className="tnum font-medium text-ink">
                {formatBytes(scope.bytes_facturados)}
              </span>{" "}
              of BigQuery, measured from the job&apos;s own statistics rather
              than estimated.
            </>
          )}{" "}
          It is the only endpoint here that reads the 5.5M-row fact table; the
          three rankings are served from the API&apos;s memory.
        </CardFooter>
      </Card>
    </>
  );
}

const LEAD = (
  <p>
    Who an entity&apos;s money went to in one year, and how concentrated it was.
  </p>
);
