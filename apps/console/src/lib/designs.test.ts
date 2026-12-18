import { defaultDesign } from '@dinegrid/shared';
import { describe, expect, it } from 'vitest';
import { previewUrl } from './designs';

describe('previewUrl', () => {
  it('opens the real table in preview mode with the design in the address', () => {
    const url = previewUrl('tok en', defaultDesign('neon-chaat'), { basket: true, compact: true });
    expect(url.startsWith('/t/tok%20en?preview&basket&compact#design=')).toBe(true);
    const json = decodeURIComponent(url.split('#design=')[1] ?? '');
    expect(JSON.parse(json)).toEqual(defaultDesign('neon-chaat'));
    expect(previewUrl('t', defaultDesign())).toMatch(/^\/t\/t\?preview#design=/);
  });
});
