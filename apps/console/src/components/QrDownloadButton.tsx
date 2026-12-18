import type { QrDesignDto } from '@dinegrid/shared';
import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { downloadTablePng, type TableCardInfo } from '../lib/qr-render';
import { useSession } from '../lib/session';

/**
 * Downloads one table's QR code as a 1024 px PNG, in the restaurant's saved QR style
 * (QR studio), with the table code and restaurant name under it.
 */
export function QrDownloadButton({
  info,
  className = 'button',
}: {
  info: Omit<TableCardInfo, 'restaurant'>;
  className?: string;
}) {
  const { active } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const { design } = await api.get<{ design: QrDesignDto }>('/tenant/designs/qr');
      await downloadTablePng(
        { ...info, restaurant: active?.tenantName ?? 'Restaurant' },
        design.design.qr,
        active?.logoUrl ?? null,
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => void download()}
        disabled={busy}
        aria-label={`Download PNG of table ${info.tableCode}`}
      >
        {busy ? 'Preparing…' : 'Download PNG'}
      </button>
      {error ? (
        <span className="field__error" role="alert">
          {error}
        </span>
      ) : null}
    </>
  );
}
