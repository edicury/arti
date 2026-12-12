export type CsvDelimiter = "," | "\t" | ";";

export type CsvColumnType = "number" | "boolean" | "date" | "string";

export interface ColumnStat {
  name: string;
  index: number;
  type: CsvColumnType;
  rowCount: number;
  nonNullCount: number;
  distinctCount: number;
  min?: number;
  max?: number;
  mean?: number;
}

export interface CsvParseResult {
  delimiter: CsvDelimiter;
  headers: string[];
  rows: string[][];
  warnings: string[];
}

const CANDIDATE_DELIMITERS: readonly CsvDelimiter[] = [",", "\t", ";"];
const NUMERIC_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const ISO_DATE_RE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const SLASH_DATE_RE = /^(?:\d{4}\/\d{2}\/\d{2}|\d{1,2}\/\d{1,2}\/\d{4})$/;

function detectDelimiter(raw: string): CsvDelimiter {
  const sampleLines: string[] = [];
  let inQuotes = false;
  let lineStart = 0;

  for (let i = 0; i < raw.length && sampleLines.length < 10; i++) {
    const ch = raw[i];
    if (ch === '"') {
      if (inQuotes && raw[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && (ch === "\n" || ch === "\r")) {
      const line = raw.slice(lineStart, i);
      if (line.trim().length > 0) {
        sampleLines.push(line);
      }
      if (ch === "\r" && raw[i + 1] === "\n") {
        i++;
      }
      lineStart = i + 1;
    }
  }

  if (sampleLines.length < 10 && lineStart < raw.length) {
    const tail = raw.slice(lineStart);
    if (tail.trim().length > 0) {
      sampleLines.push(tail);
    }
  }

  if (sampleLines.length === 0) {
    return ",";
  }

  let bestDelimiter: CsvDelimiter = ",";
  let bestScore = -1;

  for (const candidate of CANDIDATE_DELIMITERS) {
    const counts: number[] = [];
    for (const line of sampleLines) {
      let count = 0;
      let quoted = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (quoted && line[i + 1] === '"') {
            i++;
          } else {
            quoted = !quoted;
          }
        } else if (!quoted && ch === candidate) {
          count++;
        }
      }
      counts.push(count);
    }

    const headerCount = counts[0] ?? 0;
    if (headerCount === 0) {
      continue;
    }

    let consistentLines = 0;
    let totalCount = 0;
    for (const count of counts) {
      totalCount += count;
      if (count === headerCount) {
        consistentLines++;
      }
    }

    const consistencyRatio = consistentLines / counts.length;
    const score = consistencyRatio * 1000 + totalCount;
    if (score > bestScore) {
      bestScore = score;
      bestDelimiter = candidate;
    }
  }

  return bestDelimiter;
}

export function parseCsv(raw: string): CsvParseResult {
  const input = raw.replace(/^\uFEFF/, "");
  if (input.trim().length === 0) {
    return {
      delimiter: ",",
      headers: [],
      rows: [],
      warnings: [],
    };
  }

  const delimiter = detectDelimiter(input);
  const warnings: string[] = [];
  const allRows: string[][] = [];

  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;
  let fieldStart = true;
  let justClosedQuote = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i] ?? "";

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          currentField += '"';
          i += 2;
        } else {
          inQuotes = false;
          justClosedQuote = true;
          i++;
        }
      } else {
        currentField += ch;
        i++;
      }
      continue;
    }

    if (fieldStart && ch === '"') {
      inQuotes = true;
      fieldStart = false;
      i++;
      continue;
    }

    if (ch === delimiter) {
      currentRow.push(currentField);
      currentField = "";
      fieldStart = true;
      justClosedQuote = false;
      i++;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      currentRow.push(currentField);
      allRows.push(currentRow);
      currentRow = [];
      currentField = "";
      fieldStart = true;
      justClosedQuote = false;
      if (ch === "\r" && input[i + 1] === "\n") {
        i += 2;
      } else {
        i++;
      }
      continue;
    }

    if (justClosedQuote && ch !== " " && ch !== "\t") {
      warnings.push(
        `Unexpected character '${ch}' after closing quote on row ${allRows.length + 1}`,
      );
      justClosedQuote = false;
    }

    currentField += ch;
    fieldStart = false;
    i++;
  }

  if (inQuotes) {
    warnings.push(`Unclosed quoted field on row ${allRows.length + 1}`);
  }

  if (!fieldStart || currentRow.length > 0) {
    currentRow.push(currentField);
    allRows.push(currentRow);
  }

  const headers = allRows[0] ?? [];
  const rows = allRows.slice(1);
  const expectedLength = headers.length;

  for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
    const row = rows[rowIdx];
    if (row !== undefined && row.length !== expectedLength) {
      warnings.push(
        `Row ${rowIdx + 2} has ${row.length} column${row.length === 1 ? "" : "s"} (expected ${expectedLength})`,
      );
    }
  }

  return {
    delimiter,
    headers,
    rows,
    warnings,
  };
}

function isDateValue(value: string): boolean {
  if (!ISO_DATE_RE.test(value) && !SLASH_DATE_RE.test(value)) {
    return false;
  }
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp);
}

export function inferCsvColumnStats(
  rows: readonly (readonly string[])[],
  headers: readonly string[],
): ColumnStat[] {
  const rowCount = rows.length;

  return headers.map((name, index): ColumnStat => {
    let nonNullCount = 0;
    const distinctValues = new Set<string>();

    let allNumbers = true;
    let allBooleans = true;
    let allDates = true;

    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    let sum = 0;

    for (let r = 0; r < rowCount; r++) {
      const row = rows[r];
      const cell = row?.[index];
      const trimmed = cell === undefined ? "" : cell.trim();
      if (trimmed.length === 0) {
        continue;
      }

      nonNullCount++;
      distinctValues.add(trimmed);

      if (allNumbers) {
        if (NUMERIC_RE.test(trimmed)) {
          const num = Number(trimmed);
          if (Number.isFinite(num)) {
            if (num < min) min = num;
            if (num > max) max = num;
            sum += num;
          } else {
            allNumbers = false;
          }
        } else {
          allNumbers = false;
        }
      }

      if (allBooleans) {
        const lowered = trimmed.toLowerCase();
        if (lowered !== "true" && lowered !== "false") {
          allBooleans = false;
        }
      }

      if (allDates && !isDateValue(trimmed)) {
        allDates = false;
      }
    }

    let type: CsvColumnType = "string";
    if (nonNullCount > 0) {
      if (allNumbers) {
        type = "number";
      } else if (allBooleans) {
        type = "boolean";
      } else if (allDates) {
        type = "date";
      }
    }

    const stat: ColumnStat = {
      name,
      index,
      type,
      rowCount,
      nonNullCount,
      distinctCount: distinctValues.size,
    };

    if (type === "number" && nonNullCount > 0) {
      stat.min = min;
      stat.max = max;
      stat.mean = sum / nonNullCount;
    }

    return stat;
  });
}
