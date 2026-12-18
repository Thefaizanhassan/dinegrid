import {
  TEMPLATES,
  defaultDesign,
  type GuestDesign,
  type GuestDesignDto,
  type TemplateDefinition,
} from '@dinegrid/shared';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { DevicePreview } from '../components/DevicePreview';
import { Alert, Loading, PageHeader } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { DEVICES, loadPreviewTables, type Device } from '../lib/designs';
import { useLoad } from '../lib/hooks';
import { useSession } from '../lib/session';

type Filter = 'all' | 'dark' | 'light';

/** Three colours that say what a template looks like. */
function dots(t: TemplateDefinition, brand: { primary: string; accent: string }) {
  if (!t.palette) return ['#FFFFFF', brand.primary, brand.accent];
  return [t.palette.background, t.palette.primary, t.palette.accent];
}

/**
 * Template gallery (D-208): every guest-menu template drawn live with the restaurant's own
 * menu, a preview on phone, tablet and desktop, and "Use this template", which starts a
 * draft in the studio. Guests keep seeing the published design until the owner publishes.
 */
export function GuestMenuGalleryPage() {
  const { can } = useSession();
  const navigate = useNavigate();
  const canManage = can('tenant.profile.manage');
  const [filter, setFilter] = useState<Filter>('all');
  const [previewing, setPreviewing] = useState<TemplateDefinition | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const data = useLoad(async (signal) => {
    const [{ design }, tables, { profile }] = await Promise.all([
      api.get<{ design: GuestDesignDto }>('/tenant/designs/guest', signal),
      loadPreviewTables(signal),
      api.get<{ profile: { primaryColor: string; accentColor: string } }>(
        '/tenant/profile',
        signal,
      ),
    ]);
    return { design, tables, profile };
  }, []);

  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <Alert>{data.error ?? 'Could not load the gallery'}</Alert>;
  const { design, tables, profile } = data.data;
  const brand = { primary: profile.primaryColor, accent: profile.accentColor };
  const live = design.published ?? defaultDesign();
  const liveTemplate = TEMPLATES.find((t) => t.id === live.templateId) ?? TEMPLATES[0];
  const shown = TEMPLATES.filter(
    (t) => filter === 'all' || t.scheme === filter || (t.scheme === 'auto' && filter === 'light'),
  );

  /** A design of `t` that keeps the owner's general choices from their draft. */
  function designFor(t: TemplateDefinition): GuestDesign {
    if (design.draft.templateId === t.id) return design.draft;
    if (live.templateId === t.id) return live;
    return {
      ...defaultDesign(t.id),
      showPromo: design.draft.showPromo,
      showRestaurantName: design.draft.showRestaurantName,
      headline: design.draft.headline,
    };
  }

  async function use(t: TemplateDefinition) {
    setError(null);
    if (design.draft.templateId === t.id) {
      void navigate('/guest-menu/studio');
      return;
    }
    setBusy(t.id);
    try {
      await api.put('/tenant/designs/guest/draft', {
        version: design.version,
        design: designFor(t),
      });
      void navigate('/guest-menu/studio');
    } catch (e) {
      setError(errorMessage(e));
      data.reload();
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader title="Guest menu templates">
        {canManage ? (
          <Link className="button" to="/guest-menu/studio">
            Open the studio
          </Link>
        ) : null}
      </PageHeader>
      <p className="page-intro">
        Choose how your menu looks on guests&apos; phones. Templates change the look only: your
        dishes, prices, availability and ordering stay exactly the same.
      </p>
      {error ? <Alert>{error}</Alert> : null}

      <section className="live-banner" aria-label="Live design">
        <div className="live-banner__text">
          <span className="live-dot" aria-hidden="true" />
          <div>
            <strong>
              {liveTemplate?.name ?? 'Classic'}
              {tables.count > 0
                ? `, live on ${tables.count} ${tables.count === 1 ? 'table' : 'tables'}`
                : ', live'}
            </strong>
            <p className="small muted">
              {design.publishedAt
                ? `Published ${new Date(design.publishedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}`
                : 'The standard DineGrid menu, until you publish a design.'}
              {design.hasChanges
                ? ` · Unpublished changes to ${TEMPLATES.find((t) => t.id === design.draft.templateId)?.name ?? 'a draft'}`
                : ''}
            </p>
          </div>
        </div>
        <div className="live-banner__actions">
          {canManage ? (
            <Link className="button primary" to="/guest-menu/studio">
              {design.hasChanges ? 'Continue editing' : 'Customise'}
            </Link>
          ) : null}
          {tables.url ? (
            <a className="button" href={tables.url} target="_blank" rel="noreferrer">
              Open guest menu
            </a>
          ) : null}
        </div>
      </section>

      {!tables.token ? (
        <Alert kind="info">
          Live previews use one of your tables. <Link to="/tables">Add a table</Link> to see each
          template with your own menu.
        </Alert>
      ) : null}

      <div className="gallery__bar">
        <div className="segmented" role="radiogroup" aria-label="Show templates">
          {(['all', 'dark', 'light'] as const).map((f) => (
            <button
              key={f}
              type="button"
              role="radio"
              aria-checked={filter === f}
              className={filter === f ? 'is-active' : ''}
              onClick={() => setFilter(f)}
            >
              {f === 'all' ? 'All' : f === 'dark' ? 'Dark' : 'Light'}
            </button>
          ))}
        </div>
        <p className="small muted">
          {shown.length} of {TEMPLATES.length} templates · more are on the way
        </p>
      </div>

      <ul className="gallery">
        {shown.map((t) => {
          const isLive = live.templateId === t.id;
          const isDraft = design.hasChanges && design.draft.templateId === t.id;
          return (
            <li key={t.id} className={`tpl-card${isLive ? ' tpl-card--live' : ''}`}>
              <div className="tpl-card__preview">
                {tables.token ? (
                  <DevicePreview
                    token={tables.token}
                    design={designFor(t)}
                    device="phone"
                    title={`${t.name} preview`}
                    maxHeight={360}
                    interactive={false}
                  />
                ) : (
                  <div
                    className="tpl-card__swatch"
                    style={{ background: t.palette?.background ?? '#FFFFFF' }}
                  />
                )}
                {isLive ? <span className="tpl-card__badge">Live</span> : null}
                {isDraft ? (
                  <span className="tpl-card__badge tpl-card__badge--draft">Draft</span>
                ) : null}
              </div>
              <div className="tpl-card__body">
                <div className="tpl-card__title">
                  <h2>{t.name}</h2>
                  <span className="tpl-card__dots" aria-hidden="true">
                    {dots(t, brand).map((c, i) => (
                      <span key={i} style={{ background: c }} />
                    ))}
                  </span>
                </div>
                <p className="tpl-card__tags small">
                  <span>
                    {t.scheme === 'auto' ? 'Your colours' : t.scheme === 'dark' ? 'Dark' : 'Light'}
                  </span>
                  <span>{t.style}</span>
                </p>
                <p className="small muted">{t.description}</p>
                <div className="tpl-card__actions">
                  <button
                    type="button"
                    className="button"
                    disabled={!tables.token}
                    onClick={() => setPreviewing(t)}
                    aria-label={`Preview ${t.name}`}
                  >
                    Preview
                  </button>
                  {canManage ? (
                    <button
                      type="button"
                      className="button primary"
                      disabled={busy !== null}
                      onClick={() => void use(t)}
                      aria-label={`Use ${t.name}`}
                    >
                      {busy === t.id
                        ? 'Opening…'
                        : design.draft.templateId === t.id
                          ? 'Customise'
                          : 'Use this template'}
                    </button>
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {previewing && tables.token ? (
        <PreviewDialog
          template={previewing}
          token={tables.token}
          design={designFor(previewing)}
          onUse={canManage ? () => void use(previewing) : null}
          onClose={() => setPreviewing(null)}
        />
      ) : null}
    </>
  );
}

/** Room for the device in the preview dialog: 94vh less its header and padding. */
function dialogStageHeight() {
  return Math.max(320, Math.floor(window.innerHeight * 0.94) - 120);
}

function PreviewDialog({
  template,
  token,
  design,
  onUse,
  onClose,
}: {
  template: TemplateDefinition;
  token: string;
  design: GuestDesign;
  onUse: (() => void) | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [device, setDevice] = useState<Device>('phone');
  const [fitHeight, setFitHeight] = useState(dialogStageHeight);
  useEffect(() => {
    ref.current?.showModal();
    const onResize = () => setFitHeight(dialogStageHeight());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return (
    <dialog ref={ref} className="preview-dialog" aria-labelledby="preview-title" onClose={onClose}>
      <div className="preview-dialog__head">
        <h2 id="preview-title">{template.name}</h2>
        <DeviceTabs device={device} onChange={setDevice} />
        <div className="preview-dialog__actions">
          {onUse ? (
            <button type="button" className="button primary" onClick={onUse}>
              Use this template
            </button>
          ) : null}
          <button type="button" className="button" onClick={() => ref.current?.close()}>
            Close
          </button>
        </div>
      </div>
      <div className="preview-dialog__stage">
        <DevicePreview
          token={token}
          design={design}
          device={device}
          title={`${template.name} on a ${DEVICES[device].label.toLowerCase()}`}
          fitHeight={fitHeight}
        />
      </div>
    </dialog>
  );
}

export function DeviceTabs({
  device,
  onChange,
}: {
  device: Device;
  onChange: (device: Device) => void;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label="Preview size">
      {(Object.keys(DEVICES) as Device[]).map((d) => (
        <button
          key={d}
          type="button"
          role="radio"
          aria-checked={device === d}
          className={device === d ? 'is-active' : ''}
          onClick={() => onChange(d)}
        >
          {DEVICES[d].label}
        </button>
      ))}
    </div>
  );
}
