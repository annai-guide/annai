/**
 * TSV for the model (spec §4.7): flat lists with a header row. Cells escape "<", tabs and line
 * breaks with the TSVZ tokens <lt>, <sep>, <LF> and <CR>. Objects in a cell are JSON.
 */

/** What ends a line: Unicode's line breaks (UAX #14), CRLF as one. */
export const BREAKS = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/g;

/**
 * Words on one line, for a model: a line break is written \n, as in JSON, and nothing else changes. Her instructions say that plain lines are what the user typed,
 * so whatever else she reads outside a tool's result (a title, a reminder, a photo's words) goes in through this. @param {unknown} text
 */
export const oneLine = (text) => String(text ?? '').replace(BREAKS, '\\n');

/** @param {unknown} v */
export function cell(v) {
  const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.replaceAll('<', '<lt>').replaceAll('\t', '<sep>').replaceAll('\r', '<CR>').replace(BREAKS, '<LF>');
}

/** @param {string[]} header @param {unknown[][]} rows */
export function tsv(header, rows) {
  return [header, ...rows].map((r) => r.map(cell).join('\t')).join('\n');
}
