import { AuditTable } from '../components/AuditTable';
import { PageHeader } from '../components/ui';

export function AuditPage() {
  return (
    <>
      <PageHeader title="Activity log" />
      <AuditTable path="/tenant/audit-logs" />
    </>
  );
}
