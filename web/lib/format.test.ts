import { describe, expect, it } from "vitest";

import {
  NOT_REPORTED,
  formatBytes,
  formatCount,
  formatCurrencyCompact,
  formatCurrencyExact,
  formatDate,
  formatDateTime,
  formatPercent,
  isReported,
} from "./format";

/**
 * Written as a non-breaking space on purpose. The formatters emit U+00A0
 * between a number and its unit, and a test that asserted a plain space would
 * pass only until someone "fixed" the invisible character.
 */
const NBSP = "\u00A0";

/**
 * The formatters that take a number and must never invent one.
 *
 * Kept as a table so that adding a formatter without a null path fails here
 * rather than in a ranking.
 */
const NUMERIC_FORMATTERS = [
  ["formatCount", formatCount],
  ["formatCurrencyCompact", formatCurrencyCompact],
  ["formatPercent", formatPercent],
  ["formatBytes", formatBytes],
] as const;

describe("null is not zero", () => {
  describe.each(NUMERIC_FORMATTERS)("%s", (_name, format) => {
    it.each([
      ["null", null],
      ["undefined", undefined],
      ["NaN", Number.NaN],
      ["Infinity", Number.POSITIVE_INFINITY],
    ])("renders the marker for %s", (_label, value) => {
      expect(format(value)).toBe(NOT_REPORTED);
    });

    it("never renders a zero or a NaN token for an absent value", () => {
      for (const absent of [null, undefined, Number.NaN]) {
        const output = format(absent);
        expect(output).not.toMatch(/0/);
        expect(output).not.toMatch(/NaN/);
      }
    });
  });

  it("formats a reported zero as a zero, not as the marker", () => {
    // The distinction the whole project turns on. An entity that reported
    // 0 % direct contracting said something; an entity with null did not.
    expect(formatCount(0)).toBe("0");
    expect(formatCurrencyCompact(0)).toBe("$0");
    expect(formatPercent(0)).toBe(`0,0${NBSP}%`);
    expect(formatBytes(0)).toBe(`0${NBSP}B`);
  });
});

describe("isReported", () => {
  it("accepts finite numbers including zero", () => {
    expect(isReported(0)).toBe(true);
    expect(isReported(-1)).toBe(true);
    expect(isReported(1.5e12)).toBe(true);
  });

  it("rejects null, undefined and non-finite numbers", () => {
    expect(isReported(null)).toBe(false);
    expect(isReported(undefined)).toBe(false);
    expect(isReported(Number.NaN)).toBe(false);
    expect(isReported(Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe("formatCount", () => {
  it("groups with es-CO separators", () => {
    expect(formatCount(5_485_670)).toBe("5.485.670");
    expect(formatCount(999)).toBe("999");
  });
});

describe("formatCurrencyCompact", () => {
  it("uses the Colombian long scale", () => {
    expect(formatCurrencyCompact(1.5e12)).toBe(`$1,50${NBSP}B`);
    expect(formatCurrencyCompact(363_950_000)).toBe(`$363,95${NBSP}M`);
    expect(formatCurrencyCompact(363_950_000_000)).toBe(`$363,95${NBSP}mil M`);
  });

  it("formats the live figures from the API", () => {
    // Q2 totals for SECRETARIA DISTRITAL DEL HABITAT, 2024.
    expect(formatCurrencyCompact(1_503_430_149_950)).toBe(`$1,50${NBSP}B`);
    expect(formatCurrencyCompact(4_623_781_606)).toBe(`$4,62${NBSP}mil M`);
    expect(formatCurrencyCompact(972_027_205_599)).toBe(`$972,03${NBSP}mil M`);
  });

  it("falls back to grouped digits below a million", () => {
    expect(formatCurrencyCompact(250_000)).toBe("$250.000");
    expect(formatCurrencyCompact(999_999)).toBe("$999.999");
  });

  it("promotes at a tier boundary instead of printing 1.000,00 of the tier below", () => {
    expect(formatCurrencyCompact(999_999_999_999)).toBe(`$1,00${NBSP}B`);
    expect(formatCurrencyCompact(999_999_999.9)).toBe(`$1,00${NBSP}mil M`);
  });

  it("keeps the sign outside the currency symbol", () => {
    expect(formatCurrencyCompact(-1.5e12)).toBe(`-$1,50${NBSP}B`);
  });
});

describe("formatCurrencyExact", () => {
  it("prints every digit, for the title attribute", () => {
    const output = formatCurrencyExact(1_503_430_149_950);
    expect(output).toContain("1.503.430.149.950");
    expect(output).toMatch(/COP$/);
  });

  it("says so in words when there is nothing to print", () => {
    // A tooltip reading "—" explains nothing; this string is read aloud by
    // screen readers as the accessible name of the cell.
    expect(formatCurrencyExact(null)).toBe("Not reported");
  });
});

describe("formatPercent", () => {
  it("renders a ratio with one decimal and a Spanish decimal comma", () => {
    expect(formatPercent(0.28246650160888215)).toBe(`28,2${NBSP}%`);
    expect(formatPercent(0.116476800572228)).toBe(`11,6${NBSP}%`);
    expect(formatPercent(0.376)).toBe(`37,6${NBSP}%`);
  });

  it("renders a full share as 100,0 %", () => {
    expect(formatPercent(1)).toBe(`100,0${NBSP}%`);
  });
});

describe("formatBytes", () => {
  it("uses binary units, matching what BigQuery bills in", () => {
    // scope.bytes_facturados, measured live.
    expect(formatBytes(168_820_736)).toBe(`161,0${NBSP}MiB`);
    expect(formatBytes(402_653_184)).toBe(`384,0${NBSP}MiB`);
    expect(formatBytes(2 ** 30)).toBe(`1,0${NBSP}GiB`);
    expect(formatBytes(2048)).toBe(`2,0${NBSP}KiB`);
  });
});

describe("dates", () => {
  it("renders in Bogotá time, not the server's", () => {
    // 16:32 UTC is 11:32 in Bogotá. On Vercel the server runs in UTC, so an
    // unpinned zone would put a Colombian pipeline's timestamp in the wrong day
    // for anything after 19:00 local.
    const loadedAt = "2026-08-05T16:32:57.980871Z";
    expect(formatDate(loadedAt)).toBe("5/08/2026");
    expect(formatDateTime(loadedAt)).toContain("11:32");
    expect(formatDateTime(loadedAt)).toMatch(/^5\/08\/2026/);
  });

  it("renders a four-digit year", () => {
    // es-CO `short` is "5/08/26". A two-digit year on a freshness stamp is the
    // one place the abbreviation can actually mislead.
    expect(formatDate("2026-08-05T16:32:57Z")).toContain("2026");
  });

  it("refuses the epoch sentinel the API returns when degraded", () => {
    // main.py answers 503 with datetime.fromtimestamp(0). Rendering it would
    // print "1/01/1970" under a "data loaded" label.
    expect(formatDate("1970-01-01T00:00:00Z")).toBe(NOT_REPORTED);
    expect(formatDateTime("1970-01-01T00:00:00Z")).toBe(NOT_REPORTED);
  });

  it("renders the marker for absent and unparseable values", () => {
    expect(formatDate(null)).toBe(NOT_REPORTED);
    expect(formatDate(undefined)).toBe(NOT_REPORTED);
    expect(formatDate("not a date")).toBe(NOT_REPORTED);
    expect(formatDateTime(null)).toBe(NOT_REPORTED);
  });
});
