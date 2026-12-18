import {
  COLOUR_ROLES,
  COLOUR_ROLE_LABELS,
  FONT_FAMILIES,
  HEADLINE_MAX_LENGTH,
  TEMPLATES,
  TEMPLATE_IDS,
  designContrastIssues,
  designSchemes,
  normaliseDesign,
  ratioText,
  resolvePalette,
  supports,
  templateById,
  type ColourRole,
  type FontChoice,
  type GuestDesign,
  type GuestDesignDto,
  type ProfileDto,
  type TemplateId,
  TABLE_ACTION_PLACEMENTS,
  TABLE_ACTION_PLACEMENT_LABELS,
  type TableActionPlacement,
} from '@dinegrid/shared';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { DevicePreview } from '../components/DevicePreview';
import { Alert, Loading, PageHeader } from '../components/ui';
import { ApiError, api, errorMessage } from '../lib/api';
import { loadPreviewTables, type Device, type PreviewTables } from '../lib/designs';
import { useLoad } from '../lib/hooks';
import { useSession } from '../lib/session';
import { DeviceTabs } from './GuestMenuGallery';

const FONT_LABELS: Record<FontChoice, string> = {
  template: "Template's font",
  system: 'System',
  serif: 'Serif',
  rounded: 'Rounded',
  mono: 'Mono',
};

const TEMPLATE_FONT_NAMES: Record<string, string> = {
  syne: 'Syne',
  poppins: 'Poppins',
  playfair: 'Playfair Display',
  jakarta: 'Plus Jakarta Sans',
  'space-mono': 'Space Mono',
  'plex-mono': 'IBM Plex Mono',
  brand: 'your branding font',
};

type Save = { state: 'saved' | 'saving' | 'pending' | 'error'; at: number | null; error?: string };

/**
 * Customise studio (D-208): change a template's colours, fonts and layout options, see it
 * on phone, tablet and desktop with the restaurant's real menu, and publish when ready.
 * Changes save as a draft by themselves; guests see them only after "Publish".
 */
export function GuestMenuStudioPage() {
  const { can } = useSession();
  const canManage = can('tenant.profile.manage');
  const loaded = useLoad(async (signal) => {
    const [{ design }, { profile }, tables] = await Promise.all([
      api.get<{ design: GuestDesignDto }>('/tenant/designs/guest', signal),
      api.get<{ profile: ProfileDto }>('/tenant/profile', signal),
      loadPreviewTables(signal),
    ]);
    return { design, profile, tables };
  }, []);

  if (loaded.loading && !loaded.data) return <Loading />;
  if (!loaded.data) return <Alert>{loaded.error ?? 'Could not load the studio'}</Alert>;
  if (!canManage) {
    return (
      <>
        <PageHeader title="Customise studio" />
        <Alert kind="info">Only the owner or a restaurant manager can change the guest menu.</Alert>
      </>
    );
  }
  return (
    <Studio
      initial={loaded.data.design}
      profile={loaded.data.profile}
      tables={loaded.data.tables}
    />
  );
}

function Studio({
  initial,
  profile,
  tables,
}: {
  initial: GuestDesignDto;
  profile: ProfileDto;
  tables: PreviewTables;
}) {
  const [dto, setDto] = useState(initial);
  const [draft, setDraft] = useState<GuestDesign>(initial.draft);
  const [save, setSave] = useState<Save>({ state: 'saved', at: initial.draftUpdatedAt });
  const [device, setDevice] = useState<Device>('phone');
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState<'publish' | 'discard' | null>(null);
  const version = useRef(initial.version);
  const pending = useRef<GuestDesign | null>(null);
  const running = useRef<Promise<void> | null>(null);

  const template = templateById(draft.templateId) ?? TEMPLATES[0];
  const brand = profile;
  const issues = designContrastIssues(draft, brand);
  const [scheme = 'light'] = designSchemes(draft, brand);
  const palette = resolvePalette(draft, brand, scheme);

  /** Saves the latest draft; one request at a time, the newest wins. */
  const flush = useCallback(async (): Promise<void> => {
    if (running.current) await running.current;
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    setSave((s) => ({ ...s, state: 'saving' }));
    const run = (async () => {
      try {
        const { design } = await api.put<{ design: GuestDesignDto }>(
          '/tenant/designs/guest/draft',
          { version: version.current, design: next },
        );
        version.current = design.version;
        setDto(design);
        setSave({ state: pending.current ? 'pending' : 'saved', at: design.draftUpdatedAt });
      } catch (e) {
        pending.current = pending.current ?? next;
        setSave({ state: 'error', at: null, error: errorMessage(e) });
        throw e;
      }
    })();
    running.current = run.catch(() => undefined);
    try {
      await run;
    } finally {
      running.current = null;
    }
  }, []);

  // Autosave shortly after the last change.
  useEffect(() => {
    if (pending.current === null) return undefined;
    const timer = setTimeout(() => void flush().catch(() => undefined), 700);
    return () => clearTimeout(timer);
  }, [draft, flush]);

  function change(patch: Partial<GuestDesign>) {
    setMessage(null);
    setDraft((d) => {
      const next = normaliseDesign({ ...d, ...patch });
      pending.current = next;
      return next;
    });
    setSave((s) => ({ ...s, state: 'pending' }));
  }

  function setColour(role: ColourRole, value: string | null) {
    const colours = Object.fromEntries(
      Object.entries(draft.colours).filter(([r]) => r !== role),
    ) as GuestDesign['colours'];
    if (value !== null) colours[role] = value.toUpperCase();
    change({ colours });
  }

  async function publish() {
    setBusy('publish');
    setMessage(null);
    try {
      await flush();
      const { design } = await api.post<{ design: GuestDesignDto }>(
        '/tenant/designs/guest/publish',
        { version: version.current },
      );
      version.current = design.version;
      setDto(design);
      setMessage({
        kind: 'success',
        text: `${template?.name ?? 'Your design'} is now live for guests.`,
      });
    } catch (e) {
      setMessage({ kind: 'error', text: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  }

  async function discard() {
    setBusy('discard');
    setMessage(null);
    try {
      await flush().catch(() => undefined);
      const { design } = await api.post<{ design: GuestDesignDto }>(
        '/tenant/designs/guest/discard',
        { version: version.current },
      );
      version.current = design.version;
      setDto(design);
      setDraft(design.draft);
      setSave({ state: 'saved', at: design.draftUpdatedAt });
      setMessage({ kind: 'success', text: 'Draft discarded: you see what guests see.' });
    } catch (e) {
      setMessage({
        kind: 'error',
        text:
          e instanceof ApiError && e.status === 409
            ? 'Reload the page and try again.'
            : errorMessage(e),
      });
    } finally {
      setBusy(null);
    }
  }

  const dirty = save.state !== 'saved' || dto.hasChanges;
  const status =
    save.state === 'error'
      ? `Not saved: ${save.error ?? 'try again'}`
      : save.state === 'saving' || save.state === 'pending'
        ? 'Draft · saving…'
        : dto.hasChanges
          ? `Draft · saved ${save.at ? timeAgo(save.at) : ''} · not yet live`
          : 'Live · guests see this design';
  const fonts = template?.fonts;

  return (
    <>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/guest-menu">Guest menu templates</Link> <span aria-hidden="true">/</span>{' '}
        Customise
      </nav>
      <PageHeader title={`Customise ${template?.name ?? ''}`}>
        <span className={`studio-status${dirty ? ' studio-status--draft' : ''}`} role="status">
          {status}
        </span>
        <button
          type="button"
          className="button"
          disabled={busy !== null || !dto.hasChanges}
          onClick={() => void discard()}
        >
          {busy === 'discard' ? 'Discarding…' : 'Discard draft'}
        </button>
        <button
          type="button"
          className="button primary"
          disabled={busy !== null || issues.length > 0 || (!dirty && dto.published !== null)}
          onClick={() => void publish()}
        >
          {busy === 'publish' ? 'Publishing…' : 'Publish'}
        </button>
      </PageHeader>
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}

      <div className="studio">
        <div className="studio__controls">
          <Panel title="Template">
            <label className="field">
              <span className="field__label">Template</span>
              <select
                value={draft.templateId}
                onChange={(e) =>
                  change({
                    templateId: e.target.value as TemplateId,
                    colours: {},
                    headingFont: 'template',
                    bodyFont: 'template',
                  })
                }
              >
                {TEMPLATE_IDS.map((id) => (
                  <option key={id} value={id}>
                    {templateById(id)?.name}
                  </option>
                ))}
              </select>
            </label>
            <p className="small muted">{template?.description}</p>
          </Panel>

          <Panel title="Branding">
            <div className="studio__logo">
              {profile.logo ? (
                <img src={profile.logo.url} alt="Your logo" width={44} height={44} />
              ) : (
                <span className="studio__logo-empty" aria-hidden="true" />
              )}
              <p className="small">
                {profile.logo ? 'Your logo shows at the top.' : 'No logo yet.'}{' '}
                <Link to="/branding">Change it in Profile &amp; branding</Link>
              </p>
            </div>
            {template && supports(template.id, 'restaurantName') ? (
              <Toggle
                label="Show the restaurant's name"
                checked={draft.showRestaurantName}
                onChange={(v) => change({ showRestaurantName: v })}
              />
            ) : null}
            {template && supports(template.id, 'headline') ? (
              <label className="field">
                <span className="field__label">Headline</span>
                <input
                  value={draft.headline}
                  maxLength={HEADLINE_MAX_LENGTH}
                  placeholder={profile.name}
                  onChange={(e) => change({ headline: e.target.value })}
                />
                <span className="field__hint">
                  The big words at the top. Empty shows your restaurant&apos;s name.
                </span>
              </label>
            ) : null}
            <Toggle
              label="Promotion banner"
              hint={
                profile.promoMessage
                  ? `"${profile.promoMessage}"`
                  : 'No promotion message yet; add one in Profile & branding.'
              }
              checked={draft.showPromo}
              onChange={(v) => change({ showPromo: v })}
            />
          </Panel>

          <Panel title="Colours">
            <p className="field__label">Primary colour</p>
            <div className="swatches" role="group" aria-label="Primary colour choices">
              {[...new Set([...(template?.swatches ?? []), profile.primaryColor])].map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`swatch${palette.primary === c ? ' is-active' : ''}`}
                  style={{ background: c }}
                  aria-label={`Primary ${c}`}
                  aria-pressed={palette.primary === c}
                  onClick={() => setColour('primary', c)}
                />
              ))}
            </div>
            <div className="colour-roles">
              {COLOUR_ROLES.map((role) => (
                <ColourRow
                  key={role}
                  role={role}
                  value={palette[role]}
                  changed={draft.colours[role] !== undefined}
                  onChange={(v) => setColour(role, v)}
                />
              ))}
            </div>
            {Object.keys(draft.colours).length > 0 ? (
              <button type="button" className="link" onClick={() => change({ colours: {} })}>
                Reset to the template&apos;s colours
              </button>
            ) : null}
            <div className={`contrast${issues.length ? ' contrast--fail' : ''}`} role="status">
              {issues.length === 0 ? (
                <p>
                  <strong>Contrast check passed.</strong> Text and buttons are easy to read
                  {designSchemes(draft, brand).length > 1 ? ' in light and dark mode' : ''}.
                </p>
              ) : (
                <>
                  <p>
                    <strong>Fix these colours to publish:</strong>
                  </p>
                  <ul>
                    {issues.map((i) => (
                      <li key={`${i.fg}-${i.bg}-${i.scheme}`}>
                        {i.where}
                        {designSchemes(draft, brand).length > 1 ? ` (${i.scheme} mode)` : ''}:{' '}
                        {ratioText(i.ratio)}, needs {i.min}:1
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </Panel>

          <Panel title="Typography">
            <label className="field">
              <span className="field__label">Headings</span>
              <select
                value={draft.headingFont}
                onChange={(e) => change({ headingFont: e.target.value as FontChoice })}
              >
                {(['template', ...FONT_FAMILIES] as FontChoice[]).map((f) => (
                  <option key={f} value={f}>
                    {f === 'template'
                      ? `${FONT_LABELS[f]} (${TEMPLATE_FONT_NAMES[fonts?.display ?? 'brand']})`
                      : FONT_LABELS[f]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field__label">Body text</span>
              <select
                value={draft.bodyFont}
                onChange={(e) => change({ bodyFont: e.target.value as FontChoice })}
              >
                {(['template', ...FONT_FAMILIES] as FontChoice[]).map((f) => (
                  <option key={f} value={f}>
                    {f === 'template'
                      ? `${FONT_LABELS[f]} (${TEMPLATE_FONT_NAMES[fonts?.body ?? 'brand']})`
                      : FONT_LABELS[f]}
                  </option>
                ))}
              </select>
            </label>
          </Panel>

          <Panel title="Layout">
            {template && supports(template.id, 'layout') ? (
              <div className="field">
                <span className="field__label">Dishes as</span>
                <div className="segmented" role="radiogroup" aria-label="Dishes as">
                  {(['list', 'grid'] as const).map((l) => (
                    <button
                      key={l}
                      type="button"
                      role="radio"
                      aria-checked={draft.layout === l}
                      className={draft.layout === l ? 'is-active' : ''}
                      onClick={() => change({ layout: l })}
                    >
                      {l === 'list' ? 'List' : 'Grid cards'}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            {template && supports(template.id, 'photos') ? (
              <Toggle
                label="Dish photos"
                checked={draft.showPhotos}
                onChange={(v) => change({ showPhotos: v })}
              />
            ) : null}
            {template && supports(template.id, 'descriptions') ? (
              <Toggle
                label="Dish descriptions"
                checked={draft.showDescriptions}
                onChange={(v) => change({ showDescriptions: v })}
              />
            ) : null}
            {template && supports(template.id, 'marquee') ? (
              <Toggle
                label="Moving strip of section names"
                checked={draft.showMarquee}
                onChange={(v) => change({ showMarquee: v })}
              />
            ) : null}
            {template && supports(template.id, 'platter') ? (
              <Toggle
                label="Thali of sections"
                hint="Up to six sections sit around the thali; more are listed under it."
                checked={draft.showPlatter}
                onChange={(v) => change({ showPlatter: v })}
              />
            ) : null}
            <label className="field">
              <span className="field__label">Call a waiter and Leave table</span>
              <select
                value={draft.tableActions}
                onChange={(e) => change({ tableActions: e.target.value as TableActionPlacement })}
                aria-describedby="table-actions-hint"
              >
                {TABLE_ACTION_PLACEMENTS.map((p) => (
                  <option key={p} value={p}>
                    {TABLE_ACTION_PLACEMENT_LABELS[p].label}
                  </option>
                ))}
              </select>
              <span id="table-actions-hint" className="field__hint">
                {TABLE_ACTION_PLACEMENT_LABELS[draft.tableActions].hint}. Shown once a guest has
                joined the table.
              </span>
            </label>
            <p className="small muted">
              Ratings, prep times and calories are not shown: DineGrid does not record them yet, and
              guests should only see facts about their food.
            </p>
          </Panel>
        </div>

        <div className="studio__preview">
          <div className="studio__preview-bar">
            <DeviceTabs device={device} onChange={setDevice} />
            {tables.url ? (
              <a className="small" href={tables.url} target="_blank" rel="noreferrer">
                Open the live guest menu
              </a>
            ) : null}
          </div>
          {tables.token ? (
            <DevicePreview
              token={tables.token}
              design={draft}
              device={device}
              title={`Preview on a ${device}`}
            />
          ) : (
            <Alert kind="info">
              The preview uses one of your tables. <Link to="/tables">Add a table</Link> to see your
              menu here.
            </Alert>
          )}
        </div>
      </div>
    </>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="studio__panel" aria-label={title}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="toggle-row">
      <span>
        {label}
        {hint ? <span className="field__hint">{hint}</span> : null}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

function ColourRow({
  role,
  value,
  changed,
  onChange,
}: {
  role: ColourRole;
  value: string;
  changed: boolean;
  onChange: (value: string | null) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const id = `colour-${role}`;
  const { label, hint } = COLOUR_ROLE_LABELS[role];
  return (
    <div className="colour-row">
      <input
        type="color"
        value={value.toLowerCase()}
        aria-label={`${label} colour picker`}
        onChange={(e) => onChange(e.target.value)}
      />
      <span>
        <label htmlFor={id}>{label}</label>
        <span className="field__hint" id={`${id}-hint`}>
          {hint}
        </span>
      </span>
      <input
        id={id}
        aria-describedby={`${id}-hint`}
        className="colour-row__hex"
        value={text}
        maxLength={7}
        spellCheck={false}
        onChange={(e) => {
          setText(e.target.value);
          if (/^#[0-9a-fA-F]{6}$/.test(e.target.value)) onChange(e.target.value);
        }}
      />
      {changed ? (
        <button
          type="button"
          className="link small"
          onClick={() => onChange(null)}
          aria-label={`Reset ${label}`}
        >
          Reset
        </button>
      ) : (
        <span />
      )}
    </div>
  );
}

function timeAgo(at: number) {
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return new Date(at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}
