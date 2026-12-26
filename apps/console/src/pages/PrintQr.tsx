import type { FloorDto, TableDto } from '@dinegrid/shared';
import { Link, useSearchParams } from 'react-router';
import { QrCode } from '../components/QrCode';
import { QrDownloadButton } from '../components/QrDownloadButton';
import { Alert, PageHeader, LoadState } from '../components/ui';
import { api } from '../lib/api';
import { useLoad } from '../lib/hooks';
import { useSession } from '../lib/session';
import { useClearView } from '../components/Toast';

/**
 * Printable QR stickers for an outlet's active tables (`?outlet=`), or one table
 * (`&table=`). The browser's print dialog prints only the cards (see print styles).
 */
export function PrintQrPage() {
  useClearView();
  const { active } = useSession();
  const [params] = useSearchParams();
  const branchId = params.get('outlet') ?? '';
  const tableId = params.get('table');
  const data = useLoad(
    async (signal) => {
      // Without an outlet there is nothing to ask the server for.
      if (!branchId) return { tables: [] as TableDto[], floors: [] as FloorDto[] };
      const [tables, floors] = await Promise.all([
        api.get<{ tables: TableDto[] }>(`/tenant/branches/${branchId}/tables`, signal),
        api.get<{ floors: FloorDto[] }>(`/tenant/branches/${branchId}/floors?status=all`, signal),
      ]);
      return { tables: tables.tables, floors: floors.floors };
    },
    [branchId],
  );
  const floorName = new Map((data.data?.floors ?? []).map((f) => [f.id, f.name]));
  const cards = (data.data?.tables ?? []).flatMap((t) =>
    t.qr && (tableId === null || t.id === tableId) ? [{ ...t, qrUrl: t.qr.url }] : [],
  );

  return (
    <>
      <div className="no-print">
        <PageHeader title="Print QR codes">
          <Link className="button" to={`/tables?outlet=${branchId}`}>
            Back to tables
          </Link>
          {cards.length > 0 ? (
            <Link className="button" to="/qr-studio">
              Design stands and download all
            </Link>
          ) : null}
          {cards.length > 0 ? (
            <button type="button" className="primary" onClick={() => window.print()}>
              Print
            </button>
          ) : null}
        </PageHeader>
        <p className="muted">
          One card per table. Each code opens this table&apos;s page for guests; a regenerated code
          needs a new print.
        </p>
      </div>
      {!branchId ? <Alert>Choose an outlet on the Tables page first.</Alert> : null}
      <LoadState of={data} />
      {data.data && cards.length === 0 ? <p className="empty">No active tables to print.</p> : null}
      <div className="qr-sheet">
        {cards.map((t) => (
          <figure className="qr-card" key={t.id}>
            <p className="qr-card__restaurant">{active?.tenantName}</p>
            <QrCode value={t.qrUrl} label={`QR code for table ${t.code}`} size={180} />
            <figcaption>
              <strong className="qr-card__table">Table {t.code}</strong>
              <span className="small">{floorName.get(t.floorId)}</span>
              <span className="small">Scan with your phone camera</span>
              <span className="qr-card__url">{t.qrUrl}</span>
            </figcaption>
            <div className="no-print">
              <QrDownloadButton
                className="button small"
                info={{ url: t.qrUrl, tableCode: t.code }}
              />
            </div>
          </figure>
        ))}
      </div>
    </>
  );
}
