import { describe, expect, it } from 'vitest';
import { parseBlocks, parseInline, safeHref } from './markdown';

describe('legal page markdown', () => {
  it('reads headings, paragraphs and lists', () => {
    expect(parseBlocks('# Title\n\nOne\ntwo\n- a\n- b\n\n1. x\n2. y\n## Next')).toEqual([
      { kind: 'heading', level: 2, text: 'Title' },
      { kind: 'paragraph', text: 'One two' },
      { kind: 'list', ordered: false, items: ['a', 'b'] },
      { kind: 'list', ordered: true, items: ['x', 'y'] },
      { kind: 'heading', level: 3, text: 'Next' },
    ]);
  });
  it('reads bold, missing details and only safe links', () => {
    expect(
      parseInline('By **us**, ⟦Support email⟧, [terms](/legal/terms) [x](javascript:alert)'),
    ).toEqual([
      { kind: 'text', text: 'By ' },
      { kind: 'bold', text: 'us' },
      { kind: 'text', text: ', ' },
      { kind: 'missing', text: 'Support email' },
      { kind: 'text', text: ', ' },
      { kind: 'link', text: 'terms', href: '/legal/terms' },
      { kind: 'text', text: ' ' },
      { kind: 'text', text: 'x' },
    ]);
    expect(safeHref('//evil.test')).toBeNull();
    expect(safeHref('http://plain.test')).toBeNull();
    expect(safeHref('https://ok.test')).toBe('https://ok.test');
    expect(safeHref('mailto:a@b.test')).toBe('mailto:a@b.test');
  });
});
