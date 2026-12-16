import Papa from 'papaparse';

export type Row = Record<string, string>;

/**
 * Parse a GTFS CSV file into rows keyed by header. Strips the UTF-8 BOM that
 * BC Transit's files start with, and trims header names.
 */
export function parseCsv(text: string): Row[] {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const result = Papa.parse<Row>(clean, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim(),
  });
  if (result.errors.length) {
    const e = result.errors[0];
    throw new Error(`CSV parse error at row ${e.row}: ${e.message}`);
  }
  return result.data;
}

/** 'HH:MM:SS' → seconds since service-day midnight. Allows hours ≥ 24. */
export function parseGtfsTime(t: string): number {
  const m = /^\s*(\d+):(\d{2}):(\d{2})\s*$/.exec(t);
  if (!m) throw new Error(`Bad GTFS time: "${t}"`);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}
