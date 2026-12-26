import type { DiningSessionDto } from '@dinegrid/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { billGapOf, billGapText, type BillGap } from '../lib/close-table';

/**
 * Closing a table: confirm first, and when orders are not billed, say so and lead to the bill
 * (D-226). Used by Open tables and by the 3D floor's side panel.
 */
export function CloseTable({
  sessionId,
  branchId,
  code,
  canBill,
  onDone,
  onError,
}: {
  sessionId: string;
  branchId: string;
  code: string;
  canBill: boolean;
  onDone: (text: string) => void;
  onError: (error: unknown) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  // Set when the server refused to close because orders are not billed (D-226).
  const [gap, setGap] = useState<BillGap | null>(null);

  async function close() {
    setBusy(true);
    try {
      await api.post<{ session: DiningSessionDto }>(`/tenant/dining-sessions/${sessionId}/close`);
      onDone(`Table ${code} is closed and free for the next guests.`);
    } catch (error) {
      const missing = billGapOf(error);
      if (missing) setGap(missing);
      else onError(error);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  if (gap) {
    return (
      <div
        className="bill-needed"
        role="alertdialog"
        aria-labelledby={`bill-needed-${sessionId}`}
        aria-describedby={`bill-needed-text-${sessionId}`}
      >
        <strong id={`bill-needed-${sessionId}`}>This table has orders without a bill</strong>
        <p id={`bill-needed-text-${sessionId}`} className="small">
          {billGapText(gap)}
          {canBill ? null : ' Ask someone who prepares bills.'}
        </p>
        <div className="inline-form">
          {canBill ? (
            <Link className="button primary" to={`/bills?outlet=${branchId}&session=${sessionId}`}>
              Prepare bill
            </Link>
          ) : null}
          <button type="button" onClick={() => setGap(null)}>
            Cancel
          </button>
        </div>
      </div>
    );
  }
  if (confirming) {
    return (
      <div className="inline-form" role="group" aria-label={`Close table ${code}?`}>
        <button type="button" className="danger" disabled={busy} onClick={() => void close()}>
          {busy ? 'Closing…' : `Close ${code}`}
        </button>
        <button type="button" onClick={() => setConfirming(false)} disabled={busy}>
          Keep open
        </button>
      </div>
    );
  }
  return (
    <button type="button" onClick={() => setConfirming(true)} aria-label={`Close table ${code}`}>
      Close table
    </button>
  );
}
