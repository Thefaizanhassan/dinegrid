import { describe, expect, it, vi } from 'vitest';
import { GuestApiError } from './api';
import { currentLocation, sendFromHere } from './location';

const here = { latitude: 12.97, longitude: 77.59, accuracyM: 12 };

describe('sendFromHere', () => {
  it('does not ask for a position the outlet does not need', async () => {
    const locate = vi.fn();
    const send = vi.fn().mockResolvedValue('ok');
    await expect(sendFromHere(false, send, locate)).resolves.toBe('ok');
    expect(locate).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('sends the position where it is needed, and nothing when there is none', async () => {
    const send = vi.fn().mockResolvedValue('ok');
    await sendFromHere(true, send, () => Promise.resolve(here));
    expect(send).toHaveBeenCalledExactlyOnceWith(here);
    send.mockClear();
    await expect(sendFromHere(true, send, () => Promise.reject(new Error('no')))).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  it('asks once more when the outlet turned it on since, and passes other errors on', async () => {
    const needs = new GuestApiError(403, 'x', [], 'LOCATION_REQUIRED');
    const send = vi.fn().mockRejectedValueOnce(needs).mockResolvedValue('ok');
    await expect(sendFromHere(false, send, () => Promise.resolve(here))).resolves.toBe('ok');
    expect(send).toHaveBeenLastCalledWith(here);
    const far = vi.fn().mockRejectedValue(new GuestApiError(403, 'far', [], 'OUTSIDE_ORDER_AREA'));
    await expect(sendFromHere(false, far, () => Promise.resolve(here))).rejects.toThrow('far');
    expect(far).toHaveBeenCalledOnce();
  });
});

describe('currentLocation', () => {
  it('reads the phone, and explains a refusal', async () => {
    const coords = { latitude: 12.97, longitude: 77.59, accuracy: 12 };
    const read = vi.fn((done: PositionCallback) => done({ coords } as GeolocationPosition));
    await expect(currentLocation({ getCurrentPosition: read })).resolves.toEqual(here);
    // A fresh position each time: an old one would refuse a guest who has just walked in.
    expect(read.mock.lastCall).toContainEqual(expect.objectContaining({ maximumAge: 0 }));
    const failing = (code: number) => ({
      getCurrentPosition: (_: PositionCallback, fail?: PositionErrorCallback | null) =>
        fail?.({ code } as GeolocationPositionError),
    });
    await expect(currentLocation(failing(1))).rejects.toThrow('Allow location');
    await expect(currentLocation(failing(3))).rejects.toThrow('could not find its location');
  });
});
