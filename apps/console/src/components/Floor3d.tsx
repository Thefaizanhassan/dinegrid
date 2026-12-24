import { FLOOR_STATUS_TEXT, type FloorTableDto, type FloorViewDto } from '@dinegrid/shared';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { api, errorMessage } from '../lib/api';
import {
  dragPlace,
  fitScale,
  floorPlan,
  keyPlace,
  placeTables,
  screenSize,
  SIGN_ROOM,
  tableCorner,
  tableNotes,
  tableShape,
  TILT_DEG,
  TURN_DEG,
  type Place,
} from '../lib/floor3d';
import { ordersText, tableDetail } from '../lib/floor';
import { formatDateTime } from '../lib/format';
import { Chairs, Settings, TableBody, type Vars } from './TableModel';
import { Alert } from './ui';

type Floor = FloorViewDto['floors'][number];

/**
 * One floor in 3D (D-229): the same tables, statuses and actions as the list, standing where
 * the restaurant put them. Selecting a table opens its panel; people who manage tables can
 * arrange them by dragging or with the arrow keys, and save.
 */
export function Floor3d({
  branchId,
  floor,
  canArrange,
  now,
  selected,
  onSelect,
  onSaved,
  actions,
}: {
  branchId: string;
  floor: Floor;
  canArrange: boolean;
  now: number;
  selected: string | null;
  onSelect: (tableId: string | null) => void;
  onSaved: (text: string) => void;
  /** The panel's controls for a table: waiter, take order, close. */
  actions: (table: FloorTableDto) => ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // While arranging: every table's place, saved together or thrown away.
  const [draft, setDraft] = useState<Map<string, Place> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const { plan, shapes, saved } = useMemo(() => {
    const shapeOf = new Map(floor.tables.map((t) => [t.table.id, tableShape(t.table.seats)]));
    const p = floorPlan([...shapeOf.values()]);
    return {
      plan: p,
      shapes: shapeOf,
      saved: placeTables(
        floor.tables.map((t) => t.table),
        p,
      ),
    };
  }, [floor.tables]);

  const scale = fitScale(plan, width);
  const size = screenSize(plan, scale);
  const stage = { w: Math.max(width, size.w + 24), h: size.h + SIGN_ROOM + 24 };
  const placeOf = (id: string) => draft?.get(id) ?? saved.get(id) ?? { x: 0, y: 0 };
  const move = (id: string, place: Place) => setDraft((d) => (d ? new Map(d).set(id, place) : d));
  const open = draft ? undefined : floor.tables.find((t) => t.table.id === selected);

  async function save() {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      // Only tables still on this floor: one archived meanwhile is no longer placed.
      const tables = floor.tables.map((t) => ({ id: t.table.id, ...placeOf(t.table.id) }));
      await api.put(`/tenant/branches/${branchId}/floors/${floor.id}/layout`, { tables });
      setDraft(null);
      onSaved(`The layout of ${floor.name} is saved.`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  // On the plate itself: the home page sets its own angles there.
  const plateStyle: Vars = {
    '--rx': `${TILT_DEG}deg`,
    '--rz': `${TURN_DEG}deg`,
    '--unscale': 1 / scale,
  };

  return (
    <section className="floor floor3d" aria-labelledby={`floor-${floor.id}`}>
      <div className="floor3d__head">
        <h2 id={`floor-${floor.id}`}>{floor.name}</h2>
        {canArrange ? (
          draft ? (
            <div className="floor3d__actions">
              <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
                {busy ? 'Saving…' : 'Save layout'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setDraft(null);
                  setError(null);
                }}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                onSelect(null);
                setDraft(new Map(saved));
              }}
            >
              Arrange tables
            </button>
          )
        ) : null}
      </div>
      {draft ? (
        <p className="small muted" role="status">
          Drag a table to where it stands. With a keyboard, choose a table with Tab and move it with
          the arrow keys (Shift for small steps). Guests and orders are not affected.
        </p>
      ) : null}
      {error ? <Alert>{error}</Alert> : null}
      <div className={`floor3d__body${open ? ' floor3d__body--open' : ''}`}>
        <div className="floor3d__frame" ref={frame}>
          <div
            className={`floor3d__stage${draft ? ' floor3d__stage--arranging' : ''}`}
            style={{ width: stage.w, height: stage.h }}
          >
            <div
              className="mk-plate floor3d__plate"
              style={{
                ...plateStyle,
                width: plan.w,
                height: plan.d,
                left: (stage.w - plan.w) / 2,
                top: SIGN_ROOM + (size.h - plan.d) / 2,
                transform: `scale3d(${scale}, ${scale}, ${scale}) rotateX(${TILT_DEG}deg) rotateZ(${TURN_DEG}deg)`,
              }}
            >
              <div className="mk-plate__edge mk-plate__edge--front" />
              <div className="mk-plate__edge mk-plate__edge--side" />
              {width > 0
                ? floor.tables.map((t) => (
                    <Table3d
                      key={t.table.id}
                      table={t}
                      shape={shapes.get(t.table.id) ?? tableShape(t.table.seats)}
                      place={placeOf(t.table.id)}
                      plan={plan}
                      scale={scale}
                      selected={selected === t.table.id}
                      arranging={draft !== null}
                      onMove={(p) => move(t.table.id, p)}
                      onSelect={() => onSelect(selected === t.table.id ? null : t.table.id)}
                    />
                  ))
                : null}
            </div>
          </div>
        </div>
        {open ? (
          <TablePanel table={open} now={now} onClose={() => onSelect(null)}>
            {actions(open)}
          </TablePanel>
        ) : null}
      </div>
    </section>
  );
}

function Table3d({
  table: t,
  shape,
  place,
  plan,
  scale,
  selected,
  arranging,
  onMove,
  onSelect,
}: {
  table: FloorTableDto;
  shape: ReturnType<typeof tableShape>;
  place: Place;
  plan: { w: number; d: number };
  scale: number;
  selected: boolean;
  arranging: boolean;
  onMove: (place: Place) => void;
  onSelect: () => void;
}) {
  const drag = useRef<{ x: number; y: number; from: Place } | null>(null);
  const corner = tableCorner(plan, shape, place);
  const notes = tableNotes(t);
  const style: Vars = {
    '--x': `${corner.x}px`,
    '--y': `${corner.y}px`,
    '--w': `${shape.w}px`,
    '--d': `${shape.d}px`,
  };

  function down(e: ReactPointerEvent<HTMLDivElement>) {
    if (!arranging || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, from: place };
  }
  function moveTo(e: ReactPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d) return;
    onMove(dragPlace(plan, shape, d.from, e.clientX - d.x, e.clientY - d.y, scale));
  }
  const up = () => {
    drag.current = null;
  };

  const label = `Table ${t.table.code}: ${FLOOR_STATUS_TEXT[t.status]}`;
  return (
    <div
      className={`mk-tb mk-tb--${t.status} mk-tb--${shape.shape} floor3d__table${selected ? ' is-selected' : ''}`}
      style={style}
      data-table={t.table.code}
      onPointerDown={down}
      onPointerMove={moveTo}
      onPointerUp={up}
      onPointerCancel={up}
      onClick={arranging ? undefined : onSelect}
    >
      <div className="mk-tb__glow" />
      <Chairs table={shape} />
      <TableBody shape={shape.shape} />
      <div className="mk-tb__top">
        <Settings table={shape} />
        <span>{t.table.code}</span>
      </div>
      <button
        type="button"
        className="mk-tb__pin floor3d__sign"
        aria-label={
          arranging ? `Move table ${t.table.code}` : [label, ...notes.map((n) => n.text)].join(', ')
        }
        aria-pressed={arranging ? undefined : selected}
        onKeyDown={(e) => {
          if (!arranging) return;
          const next = keyPlace(place, e.key, e.shiftKey);
          if (!next) return;
          e.preventDefault();
          onMove(next);
        }}
      >
        <span className="floor3d__name">
          <span className="mk-tb__dot" />
          {t.table.code} <span className="floor3d__status">· {FLOOR_STATUS_TEXT[t.status]}</span>
        </span>
        {arranging
          ? null
          : notes.map((n) => (
              <span key={n.kind} className={`floor3d__note floor3d__note--${n.kind}`}>
                {n.text}
              </span>
            ))}
      </button>
    </div>
  );
}

/** What the list's tile shows, with room to act on it. */
function TablePanel({
  table: t,
  now,
  onClose,
  children,
}: {
  table: FloorTableDto;
  now: number;
  onClose: () => void;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  // Choosing a table takes the reader (and, on a phone, the page) to its panel.
  useEffect(() => heading.current?.focus(), [t.table.id]);
  const orders = ordersText(t.orders);
  return (
    <section
      className={`panel floor3d__panel floor-tile--${t.status}`}
      aria-labelledby="floor3d-panel"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="floor3d__panel-head">
        <h3 id="floor3d-panel" ref={heading} tabIndex={-1}>
          Table {t.table.code}
        </h3>
        <button type="button" className="small" onClick={onClose}>
          Hide<span className="visually-hidden"> table {t.table.code}</span>
        </button>
      </div>
      <p>
        <strong className="floor-tile__status">{FLOOR_STATUS_TEXT[t.status]}</strong>
        {t.sitting || t.freeAt !== null ? ` · ${tableDetail(t, now)}` : ''}
      </p>
      <dl className="facts facts--stacked">
        <dt>Seats</dt>
        <dd>{t.table.seats}</dd>
        {t.sitting ? (
          <>
            <dt>Guests since</dt>
            <dd>{formatDateTime(t.sitting.openedAt)}</dd>
            <dt>Orders</dt>
            <dd>{orders || (t.orders.served > 0 ? 'All served' : 'None yet')}</dd>
          </>
        ) : null}
      </dl>
      {t.waiterCalled ? <p className="badge badge--call-call_waiter">Waiter called</p> : null}
      <div className="floor3d__panel-actions">{children}</div>
    </section>
  );
}
