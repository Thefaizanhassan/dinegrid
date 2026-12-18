import {
  DEFAULT_QR_DESIGN,
  QR_EYE_SHAPES,
  QR_MODULE_SHAPES,
  STAND_HEADLINE_MAX,
  STAND_KINDS,
  STAND_LABELS,
  STAND_SUBLINE_MAX,
  contrastRatio,
  qrStyleIssues,
  ratioText,
  type BranchDto,
  type ProfileDto,
  type QrDesign,
  type QrDesignDto,
  type TableDto,
} from '@dinegrid/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Alert, Loading, PageHeader } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useLoad } from '../lib/hooks';
import { downloadCanvas, drawTableCard, loadImage, slugForFile } from '../lib/qr-render';
import { STAND_SIZES, drawStand } from '../lib/stand-render';
import { useSession } from '../lib/session';

type StudioTable = { id: string; code: string; url: string; outlet: string };

const MODULE_LABELS = { square: 'Square', rounded: 'Rounded', dots: 'Dots' } as const;
const EYE_LABELS = { square: 'Square', rounded: 'Rounded', circle: 'Circle' } as const;

/**
 * QR code studio (D-208): the restaurant's QR style and printable table stand, drawn live
 * with a real table's code, saved for every download, and exported as PNG files. A style
 * that could be hard to scan cannot be saved or downloaded.
 */
export function QrStudioPage() {
  const { can, active } = useSession();
  const canManage = can('tenant.profile.manage');
  const loaded = useLoad(async (signal) => {
    const [{ design }, { profile }, { branches }] = await Promise.all([
      api.get<{ design: QrDesignDto }>('/tenant/designs/qr', signal),
      api.get<{ profile: ProfileDto }>('/tenant/profile', signal),
      api.get<{ branches: BranchDto[] }>('/tenant/branches', signal),
    ]);
    const lists = await Promise.all(
      branches
        .filter((b) => b.status === 'active')
        .map(async (b) => {
          const { tables } = await api.get<{ tables: TableDto[] }>(
            `/tenant/branches/${b.id}/tables`,
            signal,
          );
          return tables.flatMap((t): StudioTable[] =>
            t.status === 'active' && t.qr
              ? [{ id: t.id, code: t.code, url: t.qr.url, outlet: b.name }]
              : [],
          );
        }),
    );
    return { design, profile, tables: lists.flat() };
  }, []);

  if (loaded.loading && !loaded.data) return <Loading />;
  if (!loaded.data) return <Alert>{loaded.error ?? 'Could not load the QR studio'}</Alert>;
  return (
    <Studio
      initial={loaded.data.design}
      profile={loaded.data.profile}
      tables={loaded.data.tables}
      restaurant={active?.tenantName ?? loaded.data.profile.name}
      canManage={canManage}
    />
  );
}

function Studio({
  initial,
  profile,
  tables,
  restaurant,
  canManage,
}: {
  initial: QrDesignDto;
  profile: ProfileDto;
  tables: StudioTable[];
  restaurant: string;
  canManage: boolean;
}) {
  const [design, setDesign] = useState<QrDesign>(initial.design);
  const [version, setVersion] = useState(initial.version);
  const [saved, setSaved] = useState<QrDesign>(initial.design);
  const [tableId, setTableId] = useState(tables[0]?.id ?? '');
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const standCanvas = useRef<HTMLCanvasElement>(null);
  const codeCanvas = useRef<HTMLCanvasElement>(null);
  const table = tables.find((t) => t.id === tableId) ?? tables[0];
  const issues = qrStyleIssues(design.qr);
  const readable = issues.length === 0;
  const changed = JSON.stringify(design) !== JSON.stringify(saved);
  const textRatio = contrastRatio(design.stand.ink, design.stand.background);
  const sample: { url: string; tableCode: string } = table
    ? { url: table.url, tableCode: table.code }
    : { url: `${window.location.origin}/t/preview`, tableCode: '1' };

  useEffect(() => {
    let live = true;
    void loadImage(profile.logo?.url).then((img) => {
      if (live) setLogo(img);
    });
    return () => {
      live = false;
    };
  }, [profile.logo?.url]);

  // Redraw the previews on every change.
  useEffect(() => {
    if (standCanvas.current) {
      drawStand(standCanvas.current, { ...sample, restaurant }, design, logo);
    }
    if (codeCanvas.current) {
      drawTableCard(
        codeCanvas.current,
        { ...sample, restaurant, outlet: table?.outlet ?? '' },
        design.qr,
        design.qr.showLogo ? logo : null,
      );
    }
  }, [design, logo, sample.url, sample.tableCode, restaurant, table?.outlet]);

  function setQr(patch: Partial<QrDesign['qr']>) {
    setMessage(null);
    setDesign((d) => ({ ...d, qr: { ...d.qr, ...patch } }));
  }
  function setStand(patch: Partial<QrDesign['stand']>) {
    setMessage(null);
    setDesign((d) => ({ ...d, stand: { ...d.stand, ...patch } }));
  }

  async function save() {
    setBusy('save');
    setMessage(null);
    try {
      const res = await api.put<{ design: QrDesignDto }>('/tenant/designs/qr', { version, design });
      setVersion(res.design.version);
      setSaved(res.design.design);
      setDesign(res.design.design);
      setMessage({ kind: 'success', text: 'Saved. Every QR download now uses this design.' });
    } catch (e) {
      setMessage({ kind: 'error', text: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  }

  async function download(kind: 'stand' | 'code', which: StudioTable[]) {
    if (!readable) return;
    setBusy(kind);
    setMessage(null);
    try {
      const canvas = document.createElement('canvas');
      for (const t of which) {
        const info = { url: t.url, tableCode: t.code, restaurant };
        if (kind === 'stand') drawStand(canvas, info, design, logo);
        else
          drawTableCard(
            canvas,
            { ...info, outlet: t.outlet },
            design.qr,
            design.qr.showLogo ? logo : null,
          );
        await downloadCanvas(
          canvas,
          `${slugForFile(restaurant)}-${kind === 'stand' ? design.stand.kind : 'qr'}-table-${slugForFile(t.code)}.png`,
        );
        // Browsers drop downloads that start in the same instant.
        if (which.length > 1) await new Promise((r) => setTimeout(r, 350));
      }
    } catch (e) {
      setMessage({ kind: 'error', text: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader title="QR code studio">
        <Link className="button" to="/tables">
          Tables &amp; QR
        </Link>
        {canManage ? (
          <button
            type="button"
            className="button primary"
            disabled={busy !== null || !readable || !changed}
            onClick={() => void save()}
          >
            {busy === 'save' ? 'Saving…' : changed ? 'Save design' : 'Saved'}
          </button>
        ) : null}
      </PageHeader>
      <p className="page-intro">
        Style your QR codes and design the stand that sits on each table. Every code still opens
        that table&apos;s menu: styling never changes where it points, and a style phones may not
        read cannot be saved or downloaded.
      </p>
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      {tables.length === 0 ? (
        <Alert kind="info">
          The previews use a sample code until you <Link to="/tables">add a table</Link>; downloads
          need a table.
        </Alert>
      ) : null}

      <div className="studio">
        <div className="studio__controls">
          <Panel title="QR code">
            <ColourField
              label="Code colour"
              value={design.qr.foreground}
              onChange={(v) => setQr({ foreground: v })}
            />
            <ColourField
              label="Background"
              value={design.qr.background}
              onChange={(v) => setQr({ background: v })}
            />
            <ColourField
              label="Corner squares"
              value={design.qr.eyeColour}
              onChange={(v) => setQr({ eyeColour: v })}
            />
            <Choice
              label="Dots"
              value={design.qr.modules}
              options={QR_MODULE_SHAPES.map((m) => [m, MODULE_LABELS[m]])}
              onChange={(v) => setQr({ modules: v })}
            />
            <Choice
              label="Corners"
              value={design.qr.eyes}
              options={QR_EYE_SHAPES.map((m) => [m, EYE_LABELS[m]])}
              onChange={(v) => setQr({ eyes: v })}
            />
            <label className="toggle-row">
              <span>
                Logo in the middle
                <span className="field__hint">
                  {profile.logo
                    ? 'Uses the strongest error correction so the code still scans.'
                    : 'Add a logo in Profile & branding first.'}
                </span>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={design.qr.showLogo}
                disabled={!profile.logo}
                onChange={(e) => setQr({ showLogo: e.target.checked })}
              />
            </label>
            <div className={`contrast${readable ? '' : ' contrast--fail'}`} role="status">
              {readable ? (
                <p>
                  <strong>Scans reliably.</strong> Contrast{' '}
                  {ratioText(contrastRatio(design.qr.foreground, design.qr.background))}, quiet zone
                  and corner squares kept
                  {design.qr.showLogo && profile.logo ? ', high error correction for the logo' : ''}
                  .
                </p>
              ) : (
                <>
                  <p>
                    <strong>Phones may not read this code:</strong>
                  </p>
                  <ul>
                    {issues.map((i) => (
                      <li key={i}>{i}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
            <button type="button" className="link" onClick={() => setQr(DEFAULT_QR_DESIGN.qr)}>
              Back to plain black and white
            </button>
          </Panel>

          <Panel title="Table stand">
            <div className="stand-kinds" role="radiogroup" aria-label="Stand">
              {STAND_KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={design.stand.kind === k}
                  className={`stand-kind${design.stand.kind === k ? ' is-active' : ''}`}
                  onClick={() => setStand({ kind: k })}
                >
                  <span
                    className={`stand-kind__shape stand-kind__shape--${k}`}
                    aria-hidden="true"
                  />
                  <strong>{STAND_LABELS[k].label}</strong>
                  <span className="small muted">{STAND_SIZES[k].inches}</span>
                </button>
              ))}
            </div>
            <label className="field">
              <span className="field__label">Headline</span>
              <input
                value={design.stand.headline}
                maxLength={STAND_HEADLINE_MAX}
                onChange={(e) => setStand({ headline: e.target.value })}
              />
            </label>
            {design.stand.kind !== 'sticker' ? (
              <label className="field">
                <span className="field__label">Line under it</span>
                <input
                  value={design.stand.subline}
                  maxLength={STAND_SUBLINE_MAX}
                  onChange={(e) => setStand({ subline: e.target.value })}
                />
              </label>
            ) : null}
            <ColourField
              label="Stand colour"
              value={design.stand.background}
              onChange={(v) => setStand({ background: v })}
            />
            <ColourField
              label="Text colour"
              value={design.stand.ink}
              onChange={(v) => setStand({ ink: v })}
            />
            <ColourField
              label="Accent (table number)"
              value={design.stand.accent}
              onChange={(v) => setStand({ accent: v })}
            />
            {textRatio < 4.5 ? (
              <p className="field__error" role="alert">
                The text is hard to read on this stand colour ({ratioText(textRatio)}).
              </p>
            ) : null}
            <button
              type="button"
              className="link"
              onClick={() =>
                setStand({ background: profile.primaryColor, ink: '#FFFFFF', accent: '#FFFFFF' })
              }
            >
              Use my brand colour
            </button>
            <label className="toggle-row">
              <span>Logo on the stand</span>
              <input
                type="checkbox"
                role="switch"
                checked={design.stand.showLogo}
                disabled={!profile.logo}
                onChange={(e) => setStand({ showLogo: e.target.checked })}
              />
            </label>
            <label className="toggle-row">
              <span>Restaurant name</span>
              <input
                type="checkbox"
                role="switch"
                checked={design.stand.showName}
                onChange={(e) => setStand({ showName: e.target.checked })}
              />
            </label>
          </Panel>
        </div>

        <div className="studio__preview qr-stage">
          <div className="studio__preview-bar">
            {tables.length > 0 ? (
              <label className="qr-stage__table">
                <span className="small">Table</span>
                <select value={table?.id ?? ''} onChange={(e) => setTableId(e.target.value)}>
                  {tables.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.code} · {t.outlet}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <span className="small muted">Sample code</span>
            )}
            {table ? <span className="small muted qr-stage__url">{table.url}</span> : null}
          </div>
          <div className="qr-stage__items">
            <figure>
              <canvas
                ref={standCanvas}
                className="qr-stage__stand"
                role="img"
                aria-label={`${STAND_LABELS[design.stand.kind].label} for table ${sample.tableCode}`}
              />
              <figcaption className="small muted">
                {STAND_LABELS[design.stand.kind].label} · {STAND_SIZES[design.stand.kind].inches}
              </figcaption>
            </figure>
            <figure>
              <canvas
                ref={codeCanvas}
                className="qr-stage__code"
                role="img"
                aria-label={`QR code for table ${sample.tableCode}`}
                data-qr-url={sample.url}
              />
              <figcaption className="small muted">QR code · 1024 px</figcaption>
            </figure>
          </div>
          <div className="qr-stage__downloads">
            <button
              type="button"
              className="button primary"
              disabled={!table || !readable || busy !== null}
              onClick={() => table && void download('stand', [table])}
            >
              {busy === 'stand' ? 'Preparing…' : 'Download stand PNG'}
            </button>
            <button
              type="button"
              className="button"
              disabled={!table || !readable || busy !== null}
              onClick={() => table && void download('code', [table])}
            >
              {busy === 'code' ? 'Preparing…' : 'Download QR PNG'}
            </button>
            {tables.length > 1 ? (
              <button
                type="button"
                className="button"
                disabled={!readable || busy !== null}
                onClick={() => void download('stand', tables)}
              >
                Download stands for all {tables.length} tables
              </button>
            ) : null}
          </div>
          {changed && canManage ? (
            <p className="small muted">
              Downloads use what you see here. Save the design so the Tables page uses it too.
            </p>
          ) : null}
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

function ColourField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const id = `qr-${slugForFile(label)}`;
  return (
    <div className="colour-row colour-row--simple">
      <input
        type="color"
        value={value.toLowerCase()}
        aria-label={`${label} picker`}
        onChange={(e) => onChange(e.target.value.toUpperCase())}
      />
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="colour-row__hex"
        value={text}
        maxLength={7}
        spellCheck={false}
        onChange={(e) => {
          setText(e.target.value);
          if (/^#[0-9a-fA-F]{6}$/.test(e.target.value)) onChange(e.target.value.toUpperCase());
        }}
      />
    </div>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (value: T) => void;
}) {
  return (
    <div className="field choice-field">
      <span className="field__label">{label}</span>
      <div className="segmented" role="radiogroup" aria-label={label}>
        {options.map(([v, text]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value === v}
            className={value === v ? 'is-active' : ''}
            onClick={() => onChange(v)}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}
