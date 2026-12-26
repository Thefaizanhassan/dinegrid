import {
  SOCIAL_LABELS,
  SOCIAL_PLATFORMS,
  socialLinksSchema,
  type AdminSocialLinkDto,
  type SocialPlatform,
} from '@dinegrid/shared';
import { useRef, useState, type FormEvent } from 'react';
import { SocialIcon } from '../../components/SocialIcon';
import { useNotice } from '../../components/Toast';
import { Alert, LoadState, PageHeader, Section, TextField } from '../../components/ui';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useSubmit } from '../../lib/forms';
import { useLoad } from '../../lib/hooks';
import { useUnsavedWork } from '../../lib/unsaved';

const PLACEHOLDERS: Record<SocialPlatform, string> = {
  instagram: 'https://www.instagram.com/yourpage',
  facebook: 'https://www.facebook.com/yourpage',
  linkedin: 'https://www.linkedin.com/company/yourpage',
};

type Links = { links: AdminSocialLinkDto[] };

/** Super Admin → Social links (D-254): DineGrid's own pages, shown in the website's footer. */
export function AdminSocialPage() {
  const load = useLoad((signal) => api.get<Links>('/platform/social-links', signal), []);
  return (
    <>
      <PageHeader title="Social links" />
      <p className="muted page-intro">
        DineGrid’s official pages. Each link you add shows as an icon in the footer of every page of
        the public website, usually within a minute. A platform without a link is not shown.
      </p>
      <LoadState of={load} />
      {load.data ? <LinksForm links={load.data.links} onSaved={load.setData} /> : null}
    </>
  );
}

function LinksForm({
  links,
  onSaved,
}: {
  links: AdminSocialLinkDto[];
  onSaved: (next: Links) => void;
}) {
  const typed = (list: AdminSocialLinkDto[]) =>
    Object.fromEntries(
      SOCIAL_PLATFORMS.map((p) => [p, list.find((l) => l.platform === p)?.url ?? '']),
    ) as Record<SocialPlatform, string>;
  const [values, setValues] = useState(() => typed(links));
  const start = useRef(values);
  const dirty = SOCIAL_PLATFORMS.some((p) => values[p] !== start.current[p]);
  useUnsavedWork(dirty);
  const setNotice = useNotice();
  const { busy, errors, message, submit } = useSubmit();

  async function save(event: FormEvent) {
    event.preventDefault();
    await submit(socialLinksSchema, values, async (input) => {
      const next = await api.put<Links>('/platform/social-links', input);
      start.current = typed(next.links);
      setValues(start.current);
      onSaved(next);
      setNotice({ kind: 'success', text: 'Social links saved.' });
    });
  }

  return (
    <Section title="Official pages">
      <form className="social-form" onSubmit={(e) => void save(e)} noValidate>
        <Alert>{message}</Alert>
        {SOCIAL_PLATFORMS.map((p) => {
          const saved = links.find((l) => l.platform === p);
          return (
            <div key={p} className="social-form__row">
              <span className="social-form__icon" aria-hidden="true">
                <SocialIcon platform={p} />
              </span>
              <TextField
                label={SOCIAL_LABELS[p]}
                type="url"
                inputMode="url"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={PLACEHOLDERS[p]}
                value={values[p]}
                error={errors[p]}
                hint={
                  saved
                    ? values[p] === ''
                      ? 'Will be taken off the website when you save'
                      : `On the website since ${formatDate(saved.updatedAt)}${saved.updatedByName ? `, set by ${saved.updatedByName}` : ''}`
                    : 'Not shown on the website'
                }
                onChange={(e) => setValues({ ...values, [p]: e.target.value })}
              />
              <div className="social-form__actions">
                {saved && values[p] === saved.url ? (
                  <a
                    className="button small"
                    href={saved.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open ${SOCIAL_LABELS[p]} page`}
                  >
                    Open
                  </a>
                ) : null}
                {values[p] !== '' ? (
                  <button
                    type="button"
                    className="small quiet-danger"
                    aria-label={`Remove ${SOCIAL_LABELS[p]} link`}
                    onClick={() => setValues({ ...values, [p]: '' })}
                  >
                    Remove
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
        <div className="actions">
          <button type="submit" className="primary" disabled={busy || !dirty}>
            {busy ? 'Saving…' : 'Save links'}
          </button>
        </div>
      </form>
    </Section>
  );
}
