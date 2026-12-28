import { BadRequestException } from '@nestjs/common';

export const MAX_ROSTER_CSV_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_CSV_MIME_TYPES: ReadonlySet<string> = new Set([
  'text/csv',
  'application/csv',
  'application/vnd.ms-excel',
  'text/plain',
]);

export interface ParsedCsvRow {
  rowNumber: number;
  columnMismatch: boolean;
  record: Record<string, string>;
}

export function validateCsvUploadMetadata(params: {
  fileName: string;
  mimeType: string;
  byteSize: number;
}): void {
  const trimmedName = params.fileName.trim().toLowerCase();
  if (!trimmedName.endsWith('.csv')) {
    throw new BadRequestException({
      code: 'INVALID_FILE_EXTENSION',
      message: 'Only .csv files are permitted for roster imports',
    });
  }

  const normalizedMime = (params.mimeType.split(';')[0] ?? '')
    .trim()
    .toLowerCase();
  if (!ALLOWED_CSV_MIME_TYPES.has(normalizedMime)) {
    throw new BadRequestException({
      code: 'INVALID_MIME_TYPE',
      message: `MIME type "${params.mimeType}" is not allowed for CSV uploads`,
    });
  }

  if (params.byteSize <= 0) {
    throw new BadRequestException({
      code: 'EMPTY_CSV_FILE',
      message: 'Uploaded CSV file cannot be empty',
    });
  }

  if (params.byteSize > MAX_ROSTER_CSV_BYTES) {
    throw new BadRequestException({
      code: 'CSV_FILE_TOO_LARGE',
      message: `CSV file size (${params.byteSize} bytes) exceeds maximum limit of ${MAX_ROSTER_CSV_BYTES} bytes (5 MB)`,
    });
  }
}

export function validateCsvUploadContent(csvContent: string): void {
  if (!csvContent || csvContent.trim().length === 0) {
    throw new BadRequestException({
      code: 'EMPTY_CSV_FILE',
      message: 'Uploaded CSV file cannot be empty',
    });
  }
  if (csvContent.includes('\u0000')) {
    throw new BadRequestException({
      code: 'INVALID_CSV_CONTENT',
      message: 'Binary or null-byte content is not permitted in CSV uploads',
    });
  }
}

function parseCsvMatrix(raw: string): string[][] {
  const input = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i] ?? '';
    if (inQuotes) {
      if (ch === '"') {
        const next = input[i + 1];
        if (next === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') {
        i += 1;
      }
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (inQuotes) {
    throw new BadRequestException({
      code: 'MALFORMED_CSV',
      message: 'Unterminated quoted string in CSV input',
    });
  }

  currentRow.push(currentField.trim());
  if (currentRow.some((cell) => cell.length > 0)) {
    rows.push(currentRow);
  }

  return rows;
}

const HEADER_ALIAS_MAP: Record<string, string> = {
  registerno: 'registerNo',
  register_no: 'registerNo',
  rollnumber: 'registerNo',
  roll_number: 'registerNo',
  regno: 'registerNo',
  email: 'email',
  displayname: 'displayName',
  display_name: 'displayName',
  name: 'displayName',
  fullname: 'displayName',
  role: 'role',
  department: 'department',
  departmentid: 'department',
  program: 'program',
  programid: 'program',
  academicyear: 'academicYear',
  academic_year: 'academicYear',
  campus: 'campus',
  batch: 'batch',
  batchid: 'batch',
  section: 'section',
  sectionid: 'section',
};

export function parseRosterCsvRows(csvContent: string): ParsedCsvRow[] {
  const matrix = parseCsvMatrix(csvContent);
  const headerRow = matrix[0];
  if (!headerRow || headerRow.length === 0) {
    throw new BadRequestException({
      code: 'EMPTY_CSV_FILE',
      message: 'CSV file must contain a header row and at least one data row',
    });
  }

  const normalizedHeaders = headerRow.map((h) => {
    const key = h.toLowerCase().replace(/[\s-]+/g, '');
    return HEADER_ALIAS_MAP[key] ?? h;
  });

  const requiredColumns = ['registerNo', 'email', 'displayName'] as const;
  const headerSet = new Set(normalizedHeaders);
  const missingColumns = requiredColumns.filter((col) => !headerSet.has(col));
  if (missingColumns.length > 0) {
    throw new BadRequestException({
      code: 'MISSING_REQUIRED_CSV_COLUMNS',
      message: `CSV header is missing required column(s): ${missingColumns.join(', ')}`,
    });
  }

  const dataRows = matrix.slice(1);
  if (dataRows.length === 0) {
    throw new BadRequestException({
      code: 'EMPTY_CSV_ROWS',
      message: 'CSV file contains no student data rows',
    });
  }

  return dataRows.map((cells, idx) => {
    const record: Record<string, string> = {};
    const columnMismatch = cells.length !== normalizedHeaders.length;
    for (let c = 0; c < normalizedHeaders.length; c += 1) {
      const header = normalizedHeaders[c];
      if (!header) continue;
      record[header] = cells[c] ?? '';
    }
    return {
      rowNumber: idx + 2,
      columnMismatch,
      record,
    };
  });
}
