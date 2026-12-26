import type { LegalPageDto, LegalPageSummaryDto } from '@dinegrid/shared';
import type { ReactNode } from 'react';
import { Link, NavLink, useParams } from 'react-router';
import { Alert, Loading, LoadState } from '../components/ui';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useLoad } from '../lib/hooks';
import { Markdown } from '../lib/markdown';
import { useTitle } from '../lib/title';

/** Public legal and information pages (D-219), as the Super Admin last saved them. */
function LegalShell({
  children,
  pages,
}: {
  children: ReactNode;
  pages: LegalPageSummaryDto[] | undefined;
}) {
  return (
    <div className="legal-page">
      <header className="legal-page__top">
        <Link className="brand" to="/">
          DineGrid
        </Link>
        <Link to="/">← Home</Link>
      </header>
      <div className="legal-page__body">
        <nav className="legal-page__nav" aria-label="Legal and information pages">
          <Link to="/legal" className="legal-page__all">
            All pages
          </Link>
          <ul>
            {(pages ?? []).map((p) => (
              <li key={p.slug}>
                <NavLink to={`/legal/${p.slug}`}>{p.title}</NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <main className="legal-page__main">{children}</main>
      </div>
    </div>
  );
}

function usePages() {
  return useLoad((signal) => api.get<{ pages: LegalPageSummaryDto[] }>('/legal', signal), []);
}

export function LegalIndexPage() {
  useTitle('Legal and information');
  const pages = usePages();
  return (
    <LegalShell pages={pages.data?.pages}>
      <h1>Legal and information</h1>
      <p className="muted">
        How DineGrid works, what it does with data, and who is responsible for what.
      </p>
      <LoadState of={pages} />
      <ul className="legal-index">
        {(pages.data?.pages ?? []).map((p) => (
          <li key={p.slug}>
            <Link to={`/legal/${p.slug}`}>{p.title}</Link>
            <span className="muted small">
              {p.audience === 'restaurants' ? 'For restaurants' : 'For everyone'}
            </span>
          </li>
        ))}
      </ul>
    </LegalShell>
  );
}

export function LegalPage() {
  const { slug = '' } = useParams();
  const pages = usePages();
  const page = useLoad(
    (signal) => api.get<{ page: LegalPageDto }>(`/legal/${encodeURIComponent(slug)}`, signal),
    [slug],
  );
  const notFound = page.error && !page.data;
  useTitle(page.data?.page.title ?? (notFound ? 'Page not found' : 'Legal and information'));
  return (
    <LegalShell pages={pages.data?.pages}>
      {page.loading && !page.data ? <Loading /> : null}
      {notFound ? (
        <>
          <h1>Page not found</h1>
          <p>
            There is no such page. See <Link to="/legal">all legal and information pages</Link>.
          </p>
        </>
      ) : null}
      {page.data ? (
        <article className="legal-article" aria-labelledby="legal-title">
          <h1 id="legal-title">{page.data.page.title}</h1>
          {page.data.page.updatedAt ? (
            <p className="muted small">Edited {formatDateTime(page.data.page.updatedAt)}</p>
          ) : null}
          {page.data.page.missing.length ? (
            <Alert kind="warning">
              This page is not final: some company details have not been filled in yet (marked like
              ⟦this⟧).
            </Alert>
          ) : null}
          <Markdown source={page.data.page.body} />
        </article>
      ) : null}
    </LegalShell>
  );
}
