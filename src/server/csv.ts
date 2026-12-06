export interface ParsedCsv {
  headers: string[];
  rows: Array<Record<string, string>>;
}

function normalizeHeader(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[\s\-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '');
}

/**
 * RFC-4180 compliant CSV parser with UTF-8 BOM stripping and row cap protection.
 */
export function parseCsvText(csvText: string, maxRows = 2000): ParsedCsv {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  if (!cleaned.trim()) {
    return { headers: [], rows: [] };
  }

  const matrix: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      if (row.some((c) => c !== '')) {
        matrix.push(row);
      }
      row = [];
      field = '';
      i++;
      if (matrix.length > maxRows + 1) {
        throw new Error(`CSV exceeds the maximum allowed limit of ${maxRows} data rows.`);
      }
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      if (row.some((c) => c !== '')) {
        matrix.push(row);
      }
      row = [];
      field = '';
      if (matrix.length > maxRows + 1) {
        throw new Error(`CSV exceeds the maximum allowed limit of ${maxRows} data rows.`);
      }
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c !== '')) {
      matrix.push(row);
    }
  }

  if (matrix.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = matrix[0].map(normalizeHeader);
  const dataRows: Array<Record<string, string>> = [];

  for (let r = 1; r < matrix.length; r++) {
    const cells = matrix[r];
    if (!cells.some((c) => c !== '')) continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (!key) continue;
      obj[key] = (cells[c] ?? '').trim();
    }
    dataRows.push(obj);
  }

  return { headers, rows: dataRows };
}
