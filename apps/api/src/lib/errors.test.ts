import { ERROR_CODES } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { AppError, errors, STATUS_BY_CODE } from './errors';

describe('AppError', () => {
  it('maps every shared error code to a status', () => {
    expect(Object.keys(STATUS_BY_CODE).sort()).toEqual([...ERROR_CODES].sort());
  });

  it('derives the status from the code and keeps the cause internal', () => {
    const cause = new Error('D1_ERROR: constraint failed');
    const err = new AppError('CONFLICT', 'Slug already taken', { cause });
    expect(err.status).toBe(409);
    expect(err.cause).toBe(cause);
    expect(err).toBeInstanceOf(Error);
  });

  it('error constructors produce the intended codes', () => {
    expect(errors.badRequest().code).toBe('BAD_REQUEST');
    expect(errors.validation([{ path: 'name', message: 'Required' }]).details).toEqual({
      fields: [{ path: 'name', message: 'Required' }],
    });
    expect(errors.unauthenticated().status).toBe(401);
    expect(errors.forbidden().status).toBe(403);
    expect(errors.notFound('Branch').message).toBe('Branch not found');
    expect(errors.conflict('Duplicate').status).toBe(409);
    expect(errors.payloadTooLarge().status).toBe(413);
    expect(errors.serviceUnavailable().status).toBe(503);
  });

  it('rateLimited sets a whole-second Retry-After of at least 1', () => {
    expect(errors.rateLimited(2.2).headers).toEqual({ 'Retry-After': '3' });
    expect(errors.rateLimited(0).headers).toEqual({ 'Retry-After': '1' });
    expect(errors.rateLimited().headers).toEqual({});
  });
});
