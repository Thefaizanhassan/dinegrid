import type { FieldIssue } from '@dinegrid/shared';
import { useState } from 'react';
import type { z } from 'zod';
import { ApiError, errorMessage } from './api';

export type FieldErrors = Record<string, string>;

export function toFieldErrors(issues: FieldIssue[]): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of issues) out[issue.path || '_'] ??= issue.message;
  return out;
}

/** zod issues → `{ path: message }` (first message per field). */
export function zodErrors(error: z.ZodError): FieldErrors {
  return toFieldErrors(error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
}

/**
 * Submit state for a form: validates with the shared schema first (the server validates
 * again), then runs `action`, mapping server field errors back onto the form.
 */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState<string | null>(null);

  async function submit<S extends z.ZodType, R>(
    schema: S | null,
    values: unknown,
    action: (parsed: z.output<S>) => Promise<R>,
  ): Promise<R | undefined> {
    setMessage(null);
    let parsed: z.output<S> = values as z.output<S>;
    if (schema) {
      const result = schema.safeParse(values);
      if (!result.success) {
        setErrors(zodErrors(result.error));
        return undefined;
      }
      parsed = result.data;
    }
    setErrors({});
    setBusy(true);
    try {
      return await action(parsed);
    } catch (error) {
      if (error instanceof ApiError && error.fields.length > 0)
        setErrors(toFieldErrors(error.fields));
      setMessage(errorMessage(error));
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  return { busy, errors, message, setMessage, submit };
}

/** The server's field errors in an API error, `{ path: message }`; empty for any other error. */
export function fieldErrors(error: unknown): FieldErrors {
  return error instanceof ApiError ? toFieldErrors(error.fields) : {};
}
