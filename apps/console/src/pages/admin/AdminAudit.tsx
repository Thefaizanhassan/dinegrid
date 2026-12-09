import { AuditTable } from '../../components/AuditTable';
import { PageHeader } from '../../components/ui';

export function AdminAuditPage() {
  return (
    <>
      <PageHeader title="Platform activity" />
      <AuditTable path="/platform/audit-logs" showTenant />
    </>
  );
}
