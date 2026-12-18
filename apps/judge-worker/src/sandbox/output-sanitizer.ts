export const MAX_OUTPUT_BYTES = 64 * 1024; // 64 KB

// Matches CSI, OSC, and single-char ESC ANSI sequences
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_REGEX = /\x1B(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1B]*(?:\x07|\x1B\\)|[@-Z\\-_])/g;

const SCRIPT_BLOCK_REGEX = /<script\b[^>]*>[\s\S]*?<\/script>/gi;
const EVENT_HANDLER_REGEX = /\bon[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const JAVASCRIPT_URI_REGEX = /javascript\s*:/gi;

export function stripAnsiSequences(input: string): string {
  return input.replace(ANSI_ESCAPE_REGEX, '');
}

export function truncateToMaxBytes(
  input: string,
  maxBytes = MAX_OUTPUT_BYTES,
): string {
  const buf = Buffer.from(input, 'utf8');
  if (buf.byteLength <= maxBytes) {
    return input;
  }
  return buf.subarray(0, maxBytes).toString('utf8');
}

/**
 * Strips ANSI escape codes, neutralizes script/HTML payloads, and enforces
 * the 64 KB output ceiling before persisting or broadcasting output.
 */
export function sanitizeOutputForStorage(
  input: string,
  maxBytes = MAX_OUTPUT_BYTES,
): string {
  const noAnsi = stripAnsiSequences(input);
  const noScripts = noAnsi
    .replace(SCRIPT_BLOCK_REGEX, '')
    .replace(EVENT_HANDLER_REGEX, '')
    .replace(JAVASCRIPT_URI_REGEX, '');

  const htmlEscaped = noScripts
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  return truncateToMaxBytes(htmlEscaped, maxBytes);
}
