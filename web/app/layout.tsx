import type { Metadata } from "next";
import { Inter } from "next/font/google";

import { AppShell } from "@/components/AppShell";

import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "SECOP II — public procurement analytics",
    template: "%s · SECOP II",
  },
  description:
    "Four questions about Colombian public procurement, over a daily ELT pipeline: direct contracting, supplier concentration, the year-end rush, and reporting coverage.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // lang="en" because the UI copy is English; the Spanish that comes from the
    // API -- entity names, sectors, scope.definicion -- is marked lang="es" at
    // the element, so a screen reader switches voice for it rather than reading
    // "Distrito Capital de Bogotá" with English phonetics.
    <html lang="en" className={`${inter.variable} h-full antialiased`}>
      <body className="min-h-full font-sans">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
