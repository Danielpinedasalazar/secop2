import Link from "next/link";

import type { Entidad } from "@/lib/api/types";
import { entityHref } from "@/lib/constants";
import { entityName, entitySubtitle } from "@/lib/entity";

/**
 * The entity cell, and the only route into Q2.
 *
 * There is no entity search endpoint, so a ranking row is the sole way to reach
 * a supplier drill-down. That makes this link part of the information
 * architecture rather than a convenience.
 */
export function EntityLink({
  entidad,
  anio,
}: {
  entidad: Entidad;
  /** The year the source page is showing, when it has one. Q4 has none. */
  anio?: number;
}) {
  const subtitle = entitySubtitle(entidad);

  return (
    <Link
      href={entityHref(entidad.entidad_sk, anio)}
      // 20rem, measured rather than chosen: at 26rem the entity column alone is
      // 448px and pushes the table past the 820px it gets at 1440. Names longer
      // than this truncate, with the full name in the title attribute.
      className="group block max-w-[20rem]"
    >
      <span
        lang="es"
        className="block truncate text-body font-medium text-brand-700 group-hover:underline"
        title={entityName(entidad)}
      >
        {entityName(entidad)}
      </span>
      {subtitle ? (
        <span lang="es" className="block truncate text-caption text-muted">
          {subtitle}
        </span>
      ) : null}
    </Link>
  );
}
