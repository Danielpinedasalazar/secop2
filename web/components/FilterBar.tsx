import Link from "next/link";
import type { ReactNode } from "react";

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
      className="rounded-card border border-hairline bg-surface px-5 py-4 shadow-card"
    >
      {/*
        items-start, not items-end. Fields carry hints of different lengths, so
        bottom-alignment puts each control at a different height and the row
        reads as broken. Labels are all one line, so aligning tops lines the
        controls up.
      */}
      <div className="flex flex-wrap items-start gap-4">{children}</div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="submit"
          className="rounded-control bg-brand-700 px-4 py-2 text-body font-medium text-white hover:bg-brand-800"
        >
          Apply
        </button>
        <Link
          href={action}
          className="text-body text-muted underline hover:text-ink"
        >
          Reset
        </Link>
        {note ? <p className="text-caption text-muted">{note}</p> : null}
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
    <div className="min-w-[10rem] flex-1">
      <label
        htmlFor={htmlFor}
        className="block text-caption font-medium text-muted"
      >
        {label}
      </label>
      {children}
      {hint ? <p className="mt-1 text-caption text-muted">{hint}</p> : null}
    </div>
  );
}

const CONTROL_CLASS =
  "mt-1 w-full rounded-control border border-hairline bg-surface px-3 py-2 text-body text-ink";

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
