import type { Entidad } from "@/lib/api/types";

/**
 * A name to put in the first column.
 *
 * `nombre_entidad_display` is nullable in dim_entidad, so the fallback chain is
 * not defensive padding: rendering an empty cell would lose the row's identity
 * entirely, and the NIT still identifies the entity to anyone who works with
 * this data. The truncated surrogate key is the last resort, and it is at least
 * the thing the drill-down URL is keyed on.
 */
export function entityName(entidad: Entidad): string {
  if (entidad.nombre_entidad_display) return entidad.nombre_entidad_display;
  if (entidad.nit_entidad) return `NIT ${entidad.nit_entidad}`;
  return `${entidad.entidad_sk.slice(0, 8)}…`;
}

/** `Bogotá · Territorial · Salud`, skipping whichever parts are null. */
export function entitySubtitle(entidad: Entidad): string {
  return [entidad.departamento, entidad.orden, entidad.sector]
    .filter((part): part is string => Boolean(part))
    .join(" · ");
}

export interface Facets {
  departamentos: string[];
  ordenes: string[];
  /** Rows whose departamento is null; they cannot be offered as an option. */
  sinDepartamento: number;
}

/**
 * Filter options, derived from the rows currently loaded.
 *
 * There is no entity search or lookup endpoint, and adding one is out of scope,
 * so this is the only source of options available. The consequence is real and
 * the UI has to admit it: these are the departments present in THIS ranking,
 * not in the country. Selecting one then re-queries the full national set, so
 * the result can contain entities that were not in the list the option came
 * from -- which is the right behaviour, but only if the label does not promise
 * otherwise.
 */
export function deriveFacets(rows: readonly Entidad[]): Facets {
  const departamentos = new Set<string>();
  const ordenes = new Set<string>();
  let sinDepartamento = 0;

  for (const row of rows) {
    if (row.departamento) departamentos.add(row.departamento);
    else sinDepartamento += 1;
    if (row.orden) ordenes.add(row.orden);
  }

  const collator = new Intl.Collator("es-CO");
  return {
    departamentos: [...departamentos].sort(collator.compare),
    ordenes: [...ordenes].sort(collator.compare),
    sinDepartamento,
  };
}
