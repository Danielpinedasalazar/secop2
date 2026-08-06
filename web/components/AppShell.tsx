import Link from "next/link";
import type { ReactNode } from "react";

import { SidebarNav, TopNav } from "@/components/Nav";

/**
 * Fixed rail at 1024px and up, horizontal nav below it.
 *
 * A 240px sidebar at 390px would leave 150px for a table, so the rail is not
 * collapsed behind a hamburger -- it is replaced by a scrolling row of the same
 * four links. No JavaScript either way.
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      {/*
        First focusable element on every page. Without it a keyboard user tabs
        the logo and four nav links before reaching the filters -- on every
        navigation, on a site whose whole purpose is comparing tables. Visually
        hidden until focused, which is the point: it costs sighted users nothing
        and saves everyone else five keystrokes per page.
      */}
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:rounded-control focus:bg-brand-700 focus:px-4 focus:py-2 focus:text-body focus:font-medium focus:text-white"
      >
        Skip to content
      </a>

      <header className="lg:sticky lg:top-0 lg:h-screen lg:w-[17rem] lg:shrink-0">
        <div className="flex h-full flex-col bg-brand-900">
          <Link href="/" className="flex items-center gap-3 px-6 py-5">
            {/* Logo mark: the second permitted use of flag yellow. */}
            <span
              aria-hidden="true"
              className="h-7 w-7 shrink-0 rounded-chip bg-accent"
            />
            <span className="min-w-0">
              <span className="block text-body font-semibold text-white">
                SECOP II
              </span>
              <span className="block text-caption text-brand-300">
                Public procurement, Colombia
              </span>
            </span>
          </Link>

          <div className="hidden lg:block">
            <SidebarNav />
          </div>

          <p className="mt-auto hidden px-6 py-5 text-caption text-brand-300 lg:block">
            Read-only view over a daily ELT pipeline. Figures are in Colombian
            pesos (COP); entity and sector names are in Spanish, as published.
          </p>
        </div>
        <TopNav />
      </header>

      {/*
        tabIndex={-1} so the skip link can move focus here. Without it the
        browser scrolls to the anchor but leaves focus on the link, and the next
        Tab returns to the navigation the user just skipped.
      */}
      <main
        id="content"
        tabIndex={-1}
        className="min-w-0 flex-1 px-4 py-6 focus:outline-none sm:px-6 lg:px-8 lg:py-8"
      >
        {children}
      </main>
    </div>
  );
}

/**
 * Page title plus the explanation each question page carries.
 *
 * On a surface rather than loose on the page background. Every other block here
 * -- filters, metrics, scope, table -- sits on a card, so leaving the one piece
 * of prose unheld read as an unstyled leftover rather than as a deliberate
 * choice, and it is the part a first-time reader needs most.
 *
 * `lead` states the question. `callout` is the part that says why the obvious
 * reading of it is wrong, and it gets the tinted rail because on these pages
 * that caveat is the actual content.
 *
 * Two columns from `lg`, and the reason is measured rather than aesthetic:
 * every block in here was capped at `max-w-prose` inside a full-width card, so
 * at 1440px roughly 40 % of the header was empty and the page opened on a band
 * of white. Prose still gets its measure -- a 100-character line is unreadable
 * and the cap is right -- but the caveat now uses the space beside it instead
 * of stacking under it, which also puts the question and its catch on screen
 * together rather than one below the other.
 */
export function PageHeader({
  title,
  lead,
  callout,
  children,
}: {
  title: string;
  lead: ReactNode;
  callout?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="mb-6 rounded-card border border-hairline bg-surface px-5 py-6 shadow-card sm:px-7 sm:py-7">
      <div
        className={
          callout
            ? "grid items-start gap-x-8 gap-y-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]"
            : ""
        }
      >
        <div className="min-w-0">
          <h1 className="text-title font-semibold text-balance text-ink">
            {title}
          </h1>
          <div className="mt-2.5 max-w-prose text-lead text-muted">{lead}</div>
        </div>

        {callout ? (
          <div className="rounded-control border-l-[3px] border-brand-700 bg-brand-50 px-4 py-3.5 text-body text-brand-900 lg:mt-1">
            {callout}
          </div>
        ) : null}
      </div>
      {children}
    </header>
  );
}
