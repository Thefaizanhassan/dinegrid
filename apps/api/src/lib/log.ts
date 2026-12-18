/**
 * Structured logging. Each entry is one object so Workers Logs can index its fields.
 * Never log secrets, passwords, OTPs, tokens or full card/UPI details.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogFields = Record<string, unknown>;

/** Turns an Error (including its cause chain) into plain fields that survive serialization. */
export function serializeError(error: unknown, depth = 0): unknown {
  if (!(error instanceof Error)) return error;
  return {
    name: error.name,
    message: error.message,
    stack: error.stack,
    ...(error.cause !== undefined && depth < 3
      ? { cause: serializeError(error.cause, depth + 1) }
      : {}),
  };
}

export function log(level: LogLevel, message: string, fields: LogFields = {}): void {
  const entry: LogFields = { level, message, ...fields };
  if ('error' in entry) entry.error = serializeError(entry.error);
  switch (level) {
    case 'error':
      console.error(entry);
      break;
    case 'warn':
      console.warn(entry);
      break;
    default:
      // eslint-disable-next-line no-console -- info/debug go to the standard log stream
      console.log(entry);
  }
}
