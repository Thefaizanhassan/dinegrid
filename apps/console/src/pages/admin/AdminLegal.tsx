import {
  fillLegal,
  LEGAL_FIELD_KEYS,
  LEGAL_FIELDS,
  type AdminLegalDto,
  type AdminLegalPageDto,
  type LegalDetails,
  type LegalField,
} from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Alert, PageHeader, Section, TextArea, TextField, LoadState } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { Markdown } from '../../lib/markdown';
import { confirmAction } from '../../components/Dialog';
import { useUnsavedWork } from '../../lib/unsaved';
import { useNotice } from '../../components/Toast';

/**
 * Super Admin → Legal pages (D-219): the operator's company details, filled into every page,
 * and each page's text. The starting text is a draft for review by the operator's lawyer.
 */
export function AdminLegalPage() {
  const view = useLoad((signal) => api.get<AdminLegalDto>('/platform/legal', signal), []);
  const [editing, setEditing] = useState<string | null>(null);
  const page = view.data?.pages.find((p) => p.slug === editing);

  return (
    <>
      <PageHeader title="Legal pages">
        <Link className="button" to="/legal" target="_blank" rel="noopener">
          View public pages
        </Link>
      </PageHeader>
      <Alert kind="info">
        DineGrid ships starting text for each page, written from how the software works. It is not
        legal advice: have it reviewed before you rely on it. Details you have not filled in show on
        the public pages as ⟦Label⟧ with a notice that the page is not final.
      </Alert>
      <LoadState of={view} />
      {view.data && page ? (
        <PageEditor
          key={page.slug}
          page={page}
          details={view.data.details}
          onDone={(next) => {
            if (next) view.setData(next);
            setEditing(null);
          }}
        />
      ) : null}
      {view.data && !page ? (
        <>
          <DetailsForm details={view.data.details} onSaved={view.setData} />
          <Section
            title="Pages"
            description="Edit the text; the public page changes as soon as you save."
          >
            <table className="table table--stack">
              <thead>
                <tr>
                  <th>Page</th>
                  <th>For</th>
                  <th>Text</th>
                  <th>Details missing</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {view.data.pages.map((p) => (
                  <tr key={p.slug}>
                    <td data-label="Page">
                      <Link to={`/legal/${p.slug}`} target="_blank" rel="noopener">
                        {p.title}
                      </Link>
                    </td>
                    <td data-label="For">
                      {p.audience === 'restaurants' ? 'Restaurants' : 'Everyone'}
                    </td>
                    <td data-label="Text">
                      {p.edited ? `Edited ${formatDateTime(p.updatedAt)}` : 'Starting text'}
                    </td>
                    <td data-label="Details missing">{p.missing.length || 'None'}</td>
                    <td>
                      <button
                        type="button"
                        className="button small"
                        onClick={() => setEditing(p.slug)}
                      >
                        Edit <span className="visually-hidden">{p.title}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        </>
      ) : null}
    </>
  );
}

function DetailsForm({
  details,
  onSaved,
}: {
  details: LegalDetails;
  onSaved: (v: AdminLegalDto) => void;
}) {
  const [values, setValues] = useState<Record<LegalField, string>>(
    () =>
      Object.fromEntries(LEGAL_FIELD_KEYS.map((k) => [k, details[k] ?? ''])) as Record<
        LegalField,
        string
      >,
  );
  const [start, setStart] = useState(values);
  useUnsavedWork(values !== start);
  const setNotice = useNotice();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSaved(await api.put<AdminLegalDto>('/platform/legal/details', { values }));
      setStart(values);
      setNotice({ kind: 'success', text: 'Details saved.' });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Company details"
      description="Filled into every page wherever it says {{key}}. Leave a field empty to show it as missing."
    >
      <form className="form-grid legal-details" onSubmit={(e) => void save(e)}>
        {LEGAL_FIELD_KEYS.map((k) => (
          <TextField
            key={k}
            label={LEGAL_FIELDS[k]}
            hint={`{{${k}}}`}
            value={values[k]}
            maxLength={300}
            onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
          />
        ))}
        <div className="actions">
          <button type="submit" className="button primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save details'}
          </button>
        </div>
        <Alert>{error}</Alert>
      </form>
    </Section>
  );
}

function PageEditor({
  page,
  details,
  onDone,
}: {
  page: AdminLegalPageDto;
  details: LegalDetails;
  onDone: (next?: AdminLegalDto) => void;
}) {
  const [title, setTitle] = useState(page.title);
  const [body, setBody] = useState(page.body);
  useUnsavedWork(title !== page.title || body !== page.body);
  const setNotice = useNotice();
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(call: () => Promise<AdminLegalDto>) {
    setBusy(true);
    setError(null);
    try {
      onDone(await call());
      setNotice({ kind: 'success', text: `${title} saved.` });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const filled = fillLegal(body, details);
  return (
    <Section
      title={`Edit: ${page.title}`}
      description={
        page.edited
          ? `Edited ${formatDateTime(page.updatedAt)}`
          : 'Showing DineGrid’s starting text'
      }
      actions={
        <button
          type="button"
          className="button small"
          onClick={() => setPreview((p) => !p)}
          aria-pressed={preview}
        >
          {preview ? 'Edit text' : 'Preview'}
        </button>
      }
    >
      <form
        className="form-grid legal-editor"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() =>
            api.put<AdminLegalDto>(`/platform/legal/pages/${page.slug}`, { title, body }),
          );
        }}
      >
        <TextField
          label="Title"
          value={title}
          maxLength={120}
          required
          onChange={(e) => setTitle(e.target.value)}
        />
        {preview ? (
          <article className="legal-article legal-article--preview" aria-label="Preview">
            <h1>{title}</h1>
            <Markdown source={filled.body} />
          </article>
        ) : (
          <TextArea
            label="Text"
            hint="# Heading, ## Section, - list item, **bold**, [link](/legal/privacy), {{company_name}} for a company detail."
            value={body}
            rows={22}
            maxLength={60000}
            required
            onChange={(e) => setBody(e.target.value)}
          />
        )}
        {filled.missing.length ? (
          <p className="muted small">Still to fill in: {filled.missing.join(', ')}.</p>
        ) : null}
        <Alert>{error}</Alert>
        <div className="actions">
          <button type="submit" className="button primary" disabled={busy}>
            Save page
          </button>
          <button type="button" className="button" disabled={busy} onClick={() => onDone()}>
            Cancel
          </button>
          {page.edited ? (
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() =>
                void confirmAction({
                  title: `Put “${page.title}” back to DineGrid’s starting text?`,
                  body: 'Your edits are lost.',
                  confirmLabel: 'Use starting text',
                  danger: true,
                }).then((yes) =>
                  yes
                    ? run(() => api.del<AdminLegalDto>(`/platform/legal/pages/${page.slug}`))
                    : undefined,
                )
              }
            >
              Back to starting text
            </button>
          ) : null}
        </div>
      </form>
    </Section>
  );
}
