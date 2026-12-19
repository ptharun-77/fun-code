function extractRawErrorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return error;
  }
  if (
    typeof error === 'number' ||
    typeof error === 'boolean' ||
    typeof error === 'bigint' ||
    error === null ||
    error === undefined
  ) {
    return String(error);
  }
  if (typeof error === 'object' && 'message' in error) {
    if (typeof error.message === 'string') {
      return error.message;
    }
  }
  try {
    return JSON.stringify(error);
  } catch {
    return 'Non-serializable error';
  }
}

export function sanitizeErrorMessage(error: unknown): string {
  const raw = extractRawErrorText(error);
  return raw
    .replace(
      /-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/g,
      '[REDACTED_KEY]',
    )
    .replace(
      /([a-z][a-z0-9+.-]*:\/\/)([^:@/\s]*):([^@/\s]+)@/gi,
      '$1$2:[REDACTED]@',
    )
    .replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(
      /\beyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\b/g,
      '[REDACTED_JWT]',
    )
    .replace(
      /\b(authorization|bearer|token|password|passwd|pwd|secret|apikey|api_key|smtp_pass)\b(\s*[:=]\s*)(?:"[^"]*"|'[^']*'|\S+)/gi,
      '$1$2[REDACTED]',
    )
    .slice(0, 1000);
}
