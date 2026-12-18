import { AuditTable } from '../components/AuditTable';
import { PageHeader } from '../components/ui';

export function AuditPage() {
  return (
    <>
      <PageHeader title="Activity log" />
      <p className="muted">
        Who did what, and when: orders, bills, menu changes, staff and settings, newest first.
        Entries cannot be edited or deleted.
      </p>
      <AuditTable path="/tenant/audit-logs" />
    </>
  );
}
