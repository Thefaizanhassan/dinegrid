import { FONT_STACKS, type PublicTableDto } from '@dinegrid/shared';
import type { CSSProperties } from 'react';
import { useParams } from 'react-router';
import { api, ApiError } from '../lib/api';
import { useLoad } from '../lib/hooks';

/**
 * What a guest sees after scanning a table's QR code: the restaurant's branding, the
 * outlet and the table. The menu and ordering arrive in later Phase 2 tasks; until then
 * this page says so plainly instead of showing buttons that do nothing.
 */
export function GuestTablePage() {
  const { token = '' } = useParams();
  const data = useLoad(
    (signal) =>
      api
        .get<PublicTableDto>(`/public/tables/${encodeURIComponent(token)}`, signal)
        .catch((error: unknown) => {
          if (error instanceof ApiError && error.status === 404) return null;
          throw error;
        }),
    [token],
  );

  if (data.loading) {
    return (
      <main className="guest guest--plain">
        <p role="status">Loading…</p>
      </main>
    );
  }
  if (data.error) {
    return (
      <main className="guest guest--plain">
        <h1>Something went wrong</h1>
        <p role="alert">{data.error}</p>
      </main>
    );
  }
  if (!data.data) {
    return (
      <main className="guest guest--plain">
        <h1>This QR code is not active</h1>
        <p>Please ask a member of staff for help.</p>
      </main>
    );
  }

  const { restaurant: r, branch, table } = data.data;
  const style = {
    '--guest-primary': r.primaryColor,
    '--guest-accent': r.accentColor,
    fontFamily: FONT_STACKS[r.fontFamily],
  } as CSSProperties;

  return (
    <main className={`guest guest--${r.themeMode}`} style={style}>
      {r.bannerUrl ? <img className="guest__banner" src={r.bannerUrl} alt="" /> : null}
      <header className="guest__head">
        {r.logoUrl ? (
          <img className="guest__logo" src={r.logoUrl} alt={`Logo of ${r.name}`} />
        ) : null}
        <div>
          <h1>{r.name}</h1>
          <p className="guest__outlet">{branch.name}</p>
        </div>
      </header>
      {r.promoMessage ? <p className="guest__promo">{r.promoMessage}</p> : null}
      <section className="guest__table" aria-label="Your table">
        <p>You are at</p>
        <p className="guest__table-code">Table {table.code}</p>
        <p className="small">{table.floorName}</p>
      </section>
      <p className="guest__note">
        Ordering from your phone is not available here yet. A member of staff will take your order.
      </p>
    </main>
  );
}
