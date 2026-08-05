"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * The only Client Component in the app.
 *
 * It needs `usePathname` to mark the active route, and nothing else here needs
 * the client at all -- the filter bars are plain forms, the tables and charts
 * are server-rendered SVG. Keeping the boundary this small is deliberate:
 * nothing in this tree can accidentally import lib/api/client.ts, which would
 * fail the build on `server-only` rather than at runtime in a browser that
 * cannot reach the API anyway.
 */
const OVERVIEW = { href: "/", label: "Overview", caption: "What this is" };

/**
 * Numbered order: Q1, Q2, Q3, Q4.
 *
 * Q2 sat last for a while, and was not even a link, because the drill-down
 * needs an `entidad_sk` that only ranking results contain. Both facts were
 * true; neither justified the result. A sidebar headed "the four questions"
 * that lists them out of order with one of them dead reads as a bug, not as a
 * constraint of the data. `/entidad` now supplies the missing key from a
 * memory-served ranking, so Q2 takes its number's place.
 */
const QUESTIONS = [
  {
    href: "/contratacion-directa",
    label: "Direct contracting",
    caption: "Q1 · rate by count and by value",
  },
  {
    href: "/entidad",
    label: "Supplier concentration",
    caption: "Q2 · who the money went to",
  },
  {
    href: "/cierre-anual",
    label: "Year-end rush",
    caption: "Q3 · Nov–Dec share of the year",
  },
  {
    href: "/ejecucion",
    label: "Reporting & execution",
    caption: "Q4 · coverage and median",
  },
] as const;

function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

/** The 3px flag-yellow rail. One of its three permitted uses. */
function Rail({ active }: { active: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`w-[3px] shrink-0 rounded-full ${
        active ? "bg-accent" : "bg-transparent"
      }`}
    />
  );
}

const ITEM_CLASS = "flex gap-3 rounded-control px-3 py-2.5";

function SidebarLink({
  href,
  label,
  caption,
  pathname,
}: {
  href: string;
  label: string;
  caption: string;
  pathname: string;
}) {
  const active = isActive(pathname, href);
  return (
    <li>
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        className={`${ITEM_CLASS} ${
          active
            ? "bg-brand-800 text-white"
            : "text-brand-100 hover:bg-brand-800/60"
        }`}
      >
        <Rail active={active} />
        <span className="min-w-0">
          <span className="block text-body font-medium">{label}</span>
          <span className="block truncate text-caption opacity-70">
            {caption}
          </span>
        </span>
      </Link>
    </li>
  );
}

export function SidebarNav() {
  const pathname = usePathname();

  return (
    <nav aria-label="Sections" className="px-3 pb-4">
      <ul>
        <SidebarLink {...OVERVIEW} pathname={pathname} />
      </ul>

      <p className="px-3 pt-4 pb-2 text-caption font-semibold tracking-wide text-brand-300 uppercase">
        The four questions
      </p>
      <ul className="space-y-1">
        {QUESTIONS.map((link) => (
          <SidebarLink key={link.href} {...link} pathname={pathname} />
        ))}
      </ul>
    </nav>
  );
}

/** Horizontal equivalent for narrow viewports, where a fixed rail cannot fit. */
export function TopNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Sections"
      className="overflow-x-auto border-b border-brand-800 bg-brand-900 lg:hidden"
    >
      <ul className="flex min-w-max gap-1 px-3 py-2">
        {[OVERVIEW, ...QUESTIONS].map((link) => {
          const active = isActive(pathname, link.href);
          return (
            <li key={link.href}>
              <Link
                href={link.href}
                aria-current={active ? "page" : undefined}
                className={`block rounded-control px-3 py-2 text-body whitespace-nowrap ${
                  active
                    ? "bg-brand-700 font-medium text-white"
                    : "text-brand-100"
                }`}
              >
                {link.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
