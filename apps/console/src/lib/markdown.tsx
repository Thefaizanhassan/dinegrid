import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router';

/**
 * A small Markdown subset for the legal pages (D-219): `#`–`###` headings, paragraphs,
 * `-` and `1.` lists, **bold**, [links](/legal/terms) and ⟦missing detail⟧ marks. It builds
 * React elements, never HTML strings, so page text cannot inject markup. Links go only to
 * site paths, https, mailto and tel.
 */
export type Block =
  | { kind: 'heading'; level: 2 | 3 | 4; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] };

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'missing'; text: string }
  | { kind: 'link'; text: string; href: string };

export function parseBlocks(source: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (para.length) blocks.push({ kind: 'paragraph', text: para.join(' ') });
    if (list) blocks.push({ kind: 'list', ...list });
    para = [];
    list = null;
  };
  for (const raw of source.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    const bullet = /^[-*]\s+(.+)$/.exec(line);
    const numbered = /^\d+[.)]\s+(.+)$/.exec(line);
    if (!line) flush();
    else if (heading?.[1] && heading[2]) {
      flush();
      blocks.push({
        kind: 'heading',
        level: (heading[1].length + 1) as 2 | 3 | 4,
        text: heading[2],
      });
    } else if (bullet?.[1] || numbered?.[1]) {
      const ordered = !bullet;
      const item = (bullet?.[1] ?? numbered?.[1]) as string;
      if (para.length || (list && list.ordered !== ordered)) flush();
      list ??= { ordered, items: [] };
      list.items.push(item);
    } else if (list && raw.startsWith('  ')) {
      list.items[list.items.length - 1] += ` ${line}`;
    } else {
      if (list) flush();
      para.push(line);
    }
  }
  flush();
  return blocks;
}

const INLINE = /\*\*(.+?)\*\*|⟦(.+?)⟧|\[([^\]]+)\]\(([^)\s]+)\)/g;

export function safeHref(href: string): string | null {
  if (/^\/(?!\/)/.test(href)) return href;
  if (/^(https:\/\/|mailto:|tel:)/i.test(href)) return href;
  return null;
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push({ kind: 'text', text: text.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ kind: 'bold', text: m[1] });
    else if (m[2] !== undefined) out.push({ kind: 'missing', text: m[2] });
    else {
      const href = safeHref(m[4] ?? '');
      out.push(
        href ? { kind: 'link', text: m[3] ?? '', href } : { kind: 'text', text: m[3] ?? '' },
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
  return out;
}

function inline(text: string): ReactNode {
  return parseInline(text).map((t, i) => {
    switch (t.kind) {
      case 'bold':
        return <strong key={i}>{t.text}</strong>;
      case 'missing':
        return (
          <mark key={i} className="legal-missing" title="Not filled in yet">
            {t.text}
          </mark>
        );
      case 'link':
        return t.href.startsWith('/') ? (
          <Link key={i} to={t.href}>
            {t.text}
          </Link>
        ) : (
          <a key={i} href={t.href} rel="noopener noreferrer">
            {t.text}
          </a>
        );
      default:
        return <Fragment key={i}>{t.text}</Fragment>;
    }
  });
}

export function Markdown({ source }: { source: string }) {
  return (
    <>
      {parseBlocks(source).map((b, i) => {
        if (b.kind === 'heading') {
          const H = `h${b.level}` as 'h2' | 'h3' | 'h4';
          return <H key={i}>{inline(b.text)}</H>;
        }
        if (b.kind === 'list') {
          const L = b.ordered ? 'ol' : 'ul';
          return (
            <L key={i}>
              {b.items.map((item, j) => (
                <li key={j}>{inline(item)}</li>
              ))}
            </L>
          );
        }
        return <p key={i}>{inline(b.text)}</p>;
      })}
    </>
  );
}
