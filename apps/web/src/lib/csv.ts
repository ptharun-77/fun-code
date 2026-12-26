function hasCsvFormulaPrefix(value: string): boolean {
  for (const ch of value) {
    const codePoint = ch.codePointAt(0) ?? 0;
    if (codePoint <= 0x20 || codePoint === 0x7f || /\s/u.test(ch)) {
      continue;
    }
    return ch === '=' || ch === '+' || ch === '-' || ch === '@';
  }
  return false;
}

export function escapeCsvCell(value: unknown): string {
  const raw =
    value === undefined || value === null
      ? ''
      : typeof value === 'string'
        ? value
        : typeof value === 'number' || typeof value === 'boolean'
          ? String(value)
          : JSON.stringify(value);

  const isNumericOrBoolean =
    typeof value === 'number' || typeof value === 'boolean';
  const safeValue =
    !isNumericOrBoolean && hasCsvFormulaPrefix(raw) ? `'${raw}` : raw;

  if (
    safeValue.includes(',') ||
    safeValue.includes('"') ||
    safeValue.includes('\n') ||
    safeValue.includes('\r')
  ) {
    return `"${safeValue.replace(/"/g, '""')}"`;
  }
  return safeValue;
}

export function rowsToCsv(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
): string {
  const lines = [
    headers.map((h) => escapeCsvCell(h)).join(','),
    ...rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(',')),
  ];
  return lines.join('\n');
}

export function downloadCsvFile(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
