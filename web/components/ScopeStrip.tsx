import type { ReactNode } from "react";

/**
 * The scope object, rendered.
 *
 * Every ranking here is a ranking *of a filtered set*, and the filter changes
 * the answer: at `min_contratos_finalizados = 1` the top of Q4 is entities with
 * one fully-paid contract. A ranking shown without its threshold is a
 * misleading ranking, so this strip is not optional furniture on any page.
 */
export function ScopeStrip({
  items,
  definition,
  note,
}: {
  items: { label: string; value: ReactNode; title?: string }[];
  /** Q4's `scope.definicion`: the mart's own filters, in Spanish, verbatim. */
  definition?: string;
  note?: ReactNode;
}) {
  return (
    <aside
      aria-label="Query scope"
      className="rounded-card border border-hairline bg-brand-50 px-5 py-4"
    >
      <dl className="flex flex-wrap gap-x-8 gap-y-3">
        {items.map((item) => (
          <div key={item.label} className="min-w-0">
            {/*
              text-muted-strong, not text-muted. Measured on the rendered page:
              #64748B on this brand-50 tint is 4,35:1, just under the 4,5 that
              body text needs. It clears on white, which is why it survived the
              palette check and only a sweep over actual text nodes caught it.
            */}
            <dt className="text-caption text-muted-strong">{item.label}</dt>
            <dd
              className="tnum text-body font-semibold text-brand-900"
              title={item.title}
            >
              {item.value}
            </dd>
          </div>
        ))}
      </dl>

      {definition ? (
        <p className="mt-4 border-t border-brand-100 pt-3 text-caption text-brand-900">
          {/*
            Rendered in Spanish, from the API, because it is the mart's own
            statement of what it does and does not cover. Paraphrasing it into
            English would make it this frontend's claim rather than the
            pipeline's, and the last sentence -- that these figures do not
            describe every contract -- is the one a reader most needs to be able
            to check against the source.
          */}
          <span className="font-semibold">Scope, from the API: </span>
          <span lang="es">{definition}</span>
        </p>
      ) : null}

      {note ? <p className="mt-3 text-caption text-muted-strong">{note}</p> : null}
    </aside>
  );
}
