import Link from "next/link";
import type { ReactNode } from "react";

import { buttonClass } from "@/components/Button";

/**
 * The filter bar, as a plain GET form.
 *
 * No `use client`, no router hooks, no JavaScript at all. Submitting navigates
 * to the same path with a new query string, which is exactly what these pages
 * already read their state from -- so the browser's own form handling does the
 * work a `useRouter().push()` would have done, and the page keeps working with
 * scripting off or still loading.
 *
 * The cost is honest: filters apply on submit rather than on change, because
 * without JS there is nothing to fire on change. For four controls that produce
 * a fresh server render each time, batching them behind one Apply is arguably
 * the better interaction anyway -- three selects changed in sequence would
 * otherwise be three full round trips.
 *
 * Unselected `<select>`s submit an empty value rather than omitting the key,
 * which readString() in lib/search-params.ts treats as absent. Sending "" to
 * the API would filter `departamento == ""` and return an empty ranking.
 */
export function FilterBar({
  action,
  children,
  note,
}: {
  action: string;
  children: ReactNode;
  note?: ReactNode;
}) {
  return (
    <form
      method="get"
      action={action}
      aria-label="Filters"
      className="rounded-card border border-hairline bg-surface px-5 py-5 shadow-card sm:px-6"
    >
      {/*
        A grid, not flex-wrap, and the difference is visible at 1200px: six
        `flex-1` fields put five on the first row and let the sixth stretch to
        the full width of the card, so a "Rows" select showing "25" ran 1100px
        wide. It read as a bug because it was one -- flex-wrap has no way to
        know the last item should keep its column.

        auto-fit makes as many 11rem tracks as fit and no more, so an orphaned
        field keeps the width of the field above it at every viewport, and the
        column count falls from six to one on its own without a breakpoint per
        page. Each page passes a different number of fields; none of them has
        to say so.
      */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] items-start gap-x-5 gap-y-4">
        {children}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-hairline pt-4">
        <button type="submit" className={buttonClass()}>
          Apply
        </button>
        <Link href={action} className={buttonClass({ variant: "quiet" })}>
          Reset
        </Link>
        {note ? (
          <p className="max-w-prose text-caption text-muted">{note}</p>
        ) : null}
      </div>
    </form>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <label
        htmlFor={htmlFor}
        className="block text-caption font-medium text-muted-strong"
      >
        {label}
      </label>
      {children}
      {hint ? (
        <p className="mt-1.5 text-caption leading-snug text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

const CONTROL_CLASS =
  "mt-1.5 w-full rounded-control border border-hairline bg-surface px-3 py-2 text-body text-ink transition-colors hover:border-brand-300";

export function SelectField({
  label,
  name,
  value,
  options,
  allLabel,
  hint,
}: {
  label: string;
  name: string;
  value: string | undefined;
  options: { value: string; label: string }[];
  /** Present when the field is optional; its value is "" -- read as absent. */
  allLabel?: string;
  hint?: string;
}) {
  return (
    <Field label={label} htmlFor={name} hint={hint}>
      <select
        id={name}
        name={name}
        defaultValue={value ?? ""}
        className={CONTROL_CLASS}
      >
        {allLabel ? <option value="">{allLabel}</option> : null}
        {options.map((option) => (
          <option key={option.value} value={option.value} lang="es">
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function NumberField({
  label,
  name,
  value,
  placeholder,
  min = 1,
  hint,
}: {
  label: string;
  name: string;
  value: number | undefined;
  placeholder?: string;
  min?: number;
  hint?: string;
}) {
  return (
    <Field label={label} htmlFor={name} hint={hint}>
      <input
        id={name}
        name={name}
        type="number"
        inputMode="numeric"
        min={min}
        defaultValue={value ?? ""}
        placeholder={placeholder}
        className={`${CONTROL_CLASS} tnum`}
      />
    </Field>
  );
}
