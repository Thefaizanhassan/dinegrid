import {
  DEFAULT_BRANDING,
  FONT_FAMILIES,
  FONT_STACKS,
  IMAGE_TYPES,
  MEDIA_RULES,
  THEME_MODES,
  updateProfileSchema,
  type BrandingPurpose,
  type ProfileDto,
} from '@dinegrid/shared';
import { useState, type FormEvent } from 'react';
import { Alert, PageHeader, SelectField, TextArea, TextField, LoadState } from '../components/ui';
import { api, ApiError, errorMessage } from '../lib/api';
import { formatBytes } from '../lib/format';
import { useSubmit } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { useSession } from '../lib/session';
import { useUnsavedWork } from '../lib/unsaved';
import { useNotice } from '../components/Toast';

type TextKey =
  | 'name'
  | 'legalName'
  | 'contactEmail'
  | 'contactPhone'
  | 'description'
  | 'websiteUrl'
  | 'promoMessage';
type FormValues = Record<TextKey, string> & {
  primaryColor: string;
  accentColor: string;
  fontFamily: ProfileDto['fontFamily'];
  themeMode: ProfileDto['themeMode'];
};

function toForm(p: ProfileDto): FormValues {
  return {
    name: p.name,
    legalName: p.legalName ?? '',
    contactEmail: p.contactEmail ?? '',
    contactPhone: p.contactPhone ?? '',
    description: p.description ?? '',
    websiteUrl: p.websiteUrl ?? '',
    promoMessage: p.promoMessage ?? '',
    primaryColor: p.primaryColor,
    accentColor: p.accentColor,
    fontFamily: p.fontFamily,
    themeMode: p.themeMode,
  };
}

/** Only the fields that changed, with empty optional text sent as null (cleared). */
function changes(base: FormValues, next: FormValues) {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(next) as (keyof FormValues)[]) {
    if (next[key] === base[key]) continue;
    const value = next[key].trim();
    out[key] = value === '' && key !== 'name' ? null : value;
  }
  return out;
}

export function BrandingPage() {
  const { can } = useSession();
  const canEdit = can('tenant.profile.manage');
  const load = useLoad((signal) => api.get<{ profile: ProfileDto }>('/tenant/profile', signal));
  if (!load.data) return <LoadState of={load} />;
  return (
    <ProfileEditor
      initial={load.data.profile}
      canEdit={canEdit}
      key={load.data.profile.updatedAt ?? 0}
      onReload={load.reload}
    />
  );
}

function ProfileEditor({
  initial,
  canEdit,
  onReload,
}: {
  initial: ProfileDto;
  canEdit: boolean;
  onReload: () => void;
}) {
  const [profile, setProfile] = useState(initial);
  const [base, setBase] = useState(() => toForm(initial));
  const [values, setValues] = useState(base);
  const setMessage = useNotice();
  useUnsavedWork(canEdit && values !== base);
  const [conflict, setConflict] = useState(false);
  const { busy, errors, message, submit } = useSubmit();
  const set = (key: keyof FormValues) => (e: { target: { value: string } }) =>
    setValues({ ...values, [key]: e.target.value });

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    const diff = changes(base, values);
    if (Object.keys(diff).length === 0) {
      setMessage({ kind: 'info', text: 'Nothing changed.' });
      return;
    }
    setConflict(false);
    await submit(updateProfileSchema, { version: profile.version, ...diff }, async (input) => {
      const res = await api
        .patch<{ profile: ProfileDto }>('/tenant/profile', input)
        .catch((error: unknown) => {
          // Someone else saved since this page loaded: offer to load their version.
          if (error instanceof ApiError && error.code === 'CONFLICT') setConflict(true);
          throw error;
        });
      setProfile(res.profile);
      const saved = toForm(res.profile);
      setBase(saved);
      setValues(saved);
      setMessage({ kind: 'success', text: 'Profile saved.' });
    });
  }

  return (
    <>
      <PageHeader title="Profile & branding" />
      {!canEdit ? (
        <Alert kind="info">Only the owner and restaurant managers can change these.</Alert>
      ) : null}

      <div className="two-col">
        <div>
          <section className="panel">
            <h2>Logo and banner</h2>
            <ImageSlot purpose="logo" profile={profile} canEdit={canEdit} onChange={setProfile} />
            <ImageSlot purpose="banner" profile={profile} canEdit={canEdit} onChange={setProfile} />
          </section>

          <form className="panel" onSubmit={onSubmit} noValidate>
            <h2>Details</h2>
            <Alert>{message}</Alert>
            {conflict ? (
              <button type="button" onClick={onReload}>
                Load the latest version
              </button>
            ) : null}
            <fieldset disabled={!canEdit || busy}>
              <TextField
                label="Restaurant name"
                value={values.name}
                error={errors.name}
                onChange={set('name')}
              />
              <TextField
                label="Legal name"
                value={values.legalName}
                error={errors.legalName}
                onChange={set('legalName')}
              />
              <TextField
                label="Contact email"
                type="email"
                value={values.contactEmail}
                error={errors.contactEmail}
                onChange={set('contactEmail')}
              />
              <TextField
                label="Contact phone"
                type="tel"
                placeholder="+919876543210"
                value={values.contactPhone}
                error={errors.contactPhone}
                onChange={set('contactPhone')}
              />
              <TextField
                label="Website"
                placeholder="https://example.com"
                value={values.websiteUrl}
                error={errors.websiteUrl}
                onChange={set('websiteUrl')}
              />
              <TextArea
                label="Description"
                rows={3}
                maxLength={500}
                value={values.description}
                error={errors.description}
                onChange={set('description')}
              />
              <TextField
                label="Promotion message"
                maxLength={140}
                hint="Short line shown to guests, e.g. today's offer"
                value={values.promoMessage}
                error={errors.promoMessage}
                onChange={set('promoMessage')}
              />
              <div className="color-row">
                <TextField
                  label="Primary colour"
                  type="color"
                  value={values.primaryColor}
                  error={errors.primaryColor}
                  onChange={(e) =>
                    setValues({ ...values, primaryColor: e.target.value.toUpperCase() })
                  }
                />
                <TextField
                  label="Accent colour"
                  type="color"
                  value={values.accentColor}
                  error={errors.accentColor}
                  onChange={(e) =>
                    setValues({ ...values, accentColor: e.target.value.toUpperCase() })
                  }
                />
              </div>
              <SelectField
                label="Font"
                value={values.fontFamily}
                options={FONT_FAMILIES.map((f) => [f, f[0]?.toUpperCase() + f.slice(1)] as const)}
                onChange={(e) =>
                  setValues({ ...values, fontFamily: e.target.value as FormValues['fontFamily'] })
                }
              />
              <SelectField
                label="Theme"
                value={values.themeMode}
                options={THEME_MODES.map(
                  (m) =>
                    [
                      m,
                      m === 'system' ? 'Follow device' : m[0]?.toUpperCase() + m.slice(1),
                    ] as const,
                )}
                onChange={(e) =>
                  setValues({ ...values, themeMode: e.target.value as FormValues['themeMode'] })
                }
              />
              {canEdit ? (
                <div className="actions">
                  <button type="submit" className="primary">
                    {busy ? 'Saving…' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setValues({
                        ...values,
                        primaryColor: DEFAULT_BRANDING.primaryColor,
                        accentColor: DEFAULT_BRANDING.accentColor,
                        fontFamily: DEFAULT_BRANDING.fontFamily,
                        themeMode: DEFAULT_BRANDING.themeMode,
                      })
                    }
                  >
                    Default branding
                  </button>
                </div>
              ) : null}
            </fieldset>
          </form>
        </div>
        <Preview values={values} profile={profile} />
      </div>
    </>
  );
}

function Preview({ values, profile }: { values: FormValues; profile: ProfileDto }) {
  return (
    <aside
      className="preview"
      aria-label="Preview"
      style={{ fontFamily: FONT_STACKS[values.fontFamily] }}
    >
      <p className="small muted">Preview</p>
      <div
        className="preview__banner"
        style={{
          background: profile.banner
            ? `center / cover url(${profile.banner.url})`
            : values.primaryColor,
        }}
      />
      <div className="preview__head">
        {profile.logo ? <img src={profile.logo.url} alt="" width={56} height={56} /> : null}
        <strong style={{ color: values.primaryColor }}>{values.name || profile.name}</strong>
      </div>
      {values.promoMessage ? (
        <p className="preview__promo" style={{ background: values.accentColor }}>
          {values.promoMessage}
        </p>
      ) : null}
      {values.description ? <p>{values.description}</p> : null}
      <button
        type="button"
        className="preview__button"
        style={{ background: values.primaryColor }}
        tabIndex={-1}
        aria-hidden
      >
        View menu
      </button>
    </aside>
  );
}

function ImageSlot({
  purpose,
  profile,
  canEdit,
  onChange,
}: {
  purpose: BrandingPurpose;
  profile: ProfileDto;
  canEdit: boolean;
  onChange: (profile: ProfileDto) => void;
}) {
  const rules = MEDIA_RULES[purpose];
  const current = profile[purpose];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = purpose === 'logo' ? 'Logo' : 'Banner';
  // The logo also heads the console's sidebar: reload the session so it changes there at once.
  const { refresh } = useSession();
  function changed(next: ProfileDto) {
    onChange(next);
    if (purpose === 'logo') void refresh().catch(() => undefined);
  }

  async function upload(file: File | undefined) {
    if (!file) return;
    setError(null);
    // Quick checks for a friendly message; the server checks the bytes themselves.
    if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) {
      setError('Use a PNG, JPEG or WebP image.');
      return;
    }
    if (file.size > rules.maxBytes) {
      setError(`The ${purpose} must be at most ${formatBytes(rules.maxBytes)}.`);
      return;
    }
    setBusy(true);
    try {
      const res = await api.upload<{ profile: ProfileDto }>(`/tenant/profile/${purpose}`, file);
      changed(res.profile);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const res = await api.del<{ profile: ProfileDto }>(`/tenant/profile/${purpose}`);
      changed(res.profile);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="image-slot">
      <h3>{label}</h3>
      {current ? (
        <img
          src={current.url}
          alt={`${label} of ${profile.name}`}
          className={`image-slot__img image-slot__img--${purpose}`}
        />
      ) : (
        <p className="muted small">No {purpose} yet.</p>
      )}
      <p className="small muted">
        PNG, JPEG or WebP, up to {formatBytes(rules.maxBytes)}, at least {rules.minWidth}×
        {rules.minHeight} px.
      </p>
      <Alert>{error}</Alert>
      {canEdit ? (
        <div className="actions">
          <label className="button">
            {busy ? 'Working…' : current ? `Replace ${purpose}` : `Upload ${purpose}`}
            <input
              type="file"
              accept={IMAGE_TYPES.join(',')}
              className="visually-hidden"
              disabled={busy}
              aria-label={`Upload ${purpose}`}
              onChange={(e) => {
                void upload(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          {current ? (
            <button type="button" onClick={remove} disabled={busy}>
              Remove
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
