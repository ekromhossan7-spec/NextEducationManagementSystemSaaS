export interface CsvColumnDef<T> {
  header: string;
  accessor: (row: T) => string | number | boolean | null | undefined;
}

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

function sanitizeCsvCell(raw: string | number | boolean | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  let str = String(raw);
  if (FORMULA_PREFIX_RE.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvString<T>(columns: CsvColumnDef<T>[], rows: T[]): string {
  const headerLine = columns.map((c) => sanitizeCsvCell(c.header)).join(',');
  const dataLines = rows.map((row) =>
    columns.map((c) => sanitizeCsvCell(c.accessor(row))).join(',')
  );
  return `\uFEFF${[headerLine, ...dataLines].join('\r\n')}`;
}

export function exportToCsv<T>(filename: string, columns: CsvColumnDef<T>[], rows: T[]): void {
  const csv = buildCsvString(columns, rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function countCsvRows(text: string): number {
  const normalized = text.replace(/^\uFEFF/, '').trim();
  if (!normalized) return 0;
  let inQuotes = false;
  let lines = 0;
  let hasCharsInLine = false;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === '"') {
      if (inQuotes && normalized[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      hasCharsInLine = true;
    } else if (!inQuotes && (ch === '\n' || ch === '\r')) {
      if (ch === '\r' && normalized[i + 1] === '\n') i++;
      if (hasCharsInLine) {
        lines++;
        hasCharsInLine = false;
      }
    } else {
      hasCharsInLine = true;
    }
  }
  if (hasCharsInLine) lines++;
  return Math.max(0, lines - 1);
}
