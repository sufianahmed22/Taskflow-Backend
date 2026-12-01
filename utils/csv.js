// CSV output that is safe to open in Excel / Sheets.
// A text cell that starts with = + - @ (or a tab / carriage return) could run as a formula,
// so we put an apostrophe in front of it. Numbers are written as they are.
export const BOM = '﻿';

export const csvCell = (value) => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  let s = String(value).replace(/\r\n|\r/g, '\n');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const toCsv = (headers, rows) =>
  BOM + [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
