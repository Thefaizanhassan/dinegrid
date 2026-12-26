import {
  ASSIGNABLE_ROLES,
  canAssign,
  invitationWhatsApp,
  inviteMemberSchema,
  ROLE_LABELS,
  updateMemberSchema,
  type BranchDto,
  type InvitationCreatedDto,
  type InvitationDto,
  type MemberDto,
  type MembershipRole,
  type RoleScope,
} from '@dinegrid/shared';
import { useId, useRef, useState, type FormEvent } from 'react';
import { ScopePicker } from '../components/ScopePicker';
import {
  Alert,
  PageHeader,
  SelectField,
  StatusBadge,
  TextField,
  LoadState,
  FilterSearch,
} from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { formatDate, formatPhone } from '../lib/format';
import { useSubmit } from '../lib/forms';
import { useLoad } from '../lib/hooks';
import { useSession } from '../lib/session';
import { CopyButton } from '../components/CopyButton';
import { useNotice } from '../components/Toast';
import { confirmAction, Dialog } from '../components/Dialog';

type Data = { members: MemberDto[]; invitations: InvitationDto[]; branches: BranchDto[] };

/** A list this long gets a search field. */
const SEARCH_FROM = 8;

export function StaffPage() {
  const { me, active, can } = useSession();
  const canManage = can('staff.manage');
  const data = useLoad<Data>(async (signal) => {
    const [m, i, b] = await Promise.all([
      api.get<{ members: MemberDto[] }>('/tenant/members', signal),
      api.get<{ invitations: InvitationDto[] }>('/tenant/members/invitations', signal),
      api.get<{ branches: BranchDto[] }>('/tenant/branches?status=active', signal),
    ]);
    return { members: m.members, invitations: i.invitations, branches: b.branches };
  });
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<MemberDto | null>(null);
  const [created, setCreated] = useState<InvitationCreatedDto | null>(null);
  const [query, setQuery] = useState('');
  const setMessage = useNotice();
  const [busy, setBusy] = useState(false);

  if (!me || !active) return null;
  const self = data.data?.members.find((m) => m.userId === me.user.id);
  const actor: RoleScope = {
    role: active.role,
    allBranches: active.allBranches,
    branchIds: self?.branchIds ?? [],
  };
  const branchName = new Map(data.data?.branches.map((b) => [b.id, b.name]));
  const scopeText = (s: { allBranches: boolean; branchIds: string[] }) =>
    s.allBranches
      ? 'All outlets'
      : s.branchIds.map((id) => branchName.get(id) ?? 'Archived outlet').join(', ');
  const wanted = query.trim().toLowerCase();
  const members = (data.data?.members ?? []).filter((m) =>
    [m.displayName, m.email, ROLE_LABELS[m.role]].some((t) => t.toLowerCase().includes(wanted)),
  );
  const canTouch = (m: MemberDto) => canManage && m.userId !== me.user.id && canAssign(actor, m);

  async function run(text: string, action: () => Promise<unknown>) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setMessage({ kind: 'success', text });
      data.reload();
    } catch (error) {
      setMessage({ kind: 'error', text: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  async function disable(m: MemberDto) {
    const yes = await confirmAction({
      title: `Disable ${m.displayName}?`,
      body: 'They are signed out of this restaurant.',
      confirmLabel: 'Disable',
      danger: true,
    });
    if (yes) {
      await run(`${m.displayName} disabled.`, () =>
        api.post(`/tenant/members/${m.membershipId}/disable`),
      );
    }
  }

  async function revoke(inv: InvitationDto) {
    const yes = await confirmAction({
      title: `Revoke the invitation for ${inv.name}?`,
      body: 'The link they were sent stops working.',
      confirmLabel: 'Revoke invitation',
      danger: true,
    });
    if (yes) {
      await run(`Invitation for ${inv.name} revoked.`, () =>
        api.post(`/tenant/members/invitations/${inv.id}/revoke`),
      );
    }
  }

  return (
    <>
      <PageHeader title="Staff">
        {canManage ? (
          <button
            type="button"
            className="primary"
            onClick={() => {
              setInviting(true);
              setCreated(null);
            }}
          >
            Invite staff
          </button>
        ) : null}
      </PageHeader>
      {created ? <InvitationLink created={created} restaurantName={active.tenantName} /> : null}
      <LoadState of={data} />
      {inviting && data.data ? (
        <InviteForm
          actor={actor}
          branches={data.data.branches}
          onCancel={() => setInviting(false)}
          onInvited={(result) => {
            setInviting(false);
            setCreated(result);
            setMessage({
              kind: 'success',
              text: `Invitation created for ${result.invitation.name}.`,
            });
            data.reload();
          }}
        />
      ) : null}
      {editing && data.data ? (
        <MemberForm
          key={editing.membershipId}
          member={editing}
          actor={actor}
          branches={data.data.branches}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setMessage({ kind: 'success', text: `${editing.displayName} updated.` });
            data.reload();
          }}
        />
      ) : null}

      {data.data ? (
        <>
          <div className="section__head section__head--bare">
            <h2>Members</h2>
            {data.data.members.length > SEARCH_FROM ? (
              <div className="section__actions">
                <FilterSearch
                  label="Find a member"
                  placeholder="Name, email or role"
                  value={query}
                  onChange={setQuery}
                />
              </div>
            ) : null}
          </div>
          {members.length === 0 ? (
            <p className="empty">No member matches “{query.trim()}”.</p>
          ) : null}
          <table className="table table--stack staff-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Outlets</th>
                <th>Status</th>
                {canManage ? <th aria-label="Actions" /> : null}
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.membershipId}>
                  <td>
                    {m.displayName}
                    <div className="small muted">{m.email}</div>
                  </td>
                  <td>{ROLE_LABELS[m.role]}</td>
                  <td>{scopeText(m)}</td>
                  <td>
                    <StatusBadge status={m.status} />
                  </td>
                  {canManage ? (
                    <td className="row-actions">
                      {canTouch(m) ? (
                        m.status === 'active' ? (
                          <>
                            <button type="button" disabled={busy} onClick={() => setEditing(m)}>
                              Edit
                            </button>
                            <button type="button" disabled={busy} onClick={() => void disable(m)}>
                              Disable
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              run(`${m.displayName} enabled.`, () =>
                                api.post(`/tenant/members/${m.membershipId}/enable`),
                              )
                            }
                          >
                            Enable
                          </button>
                        )
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>

          <h2>Invitations</h2>
          {data.data.invitations.length === 0 ? <p className="empty">No invitations.</p> : null}
          {data.data.invitations.length > 0 ? (
            <table className="table table--stack staff-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Mobile</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Outlets</th>
                  <th>Status</th>
                  <th>Expires</th>
                  {canManage ? <th aria-label="Actions" /> : null}
                </tr>
              </thead>
              <tbody>
                {data.data.invitations.map((inv) => (
                  <tr key={inv.id}>
                    <td>{inv.name}</td>
                    <td>{formatPhone(inv.phoneE164)}</td>
                    <td>{inv.email ?? <span className="muted">Not given</span>}</td>
                    <td>{ROLE_LABELS[inv.role]}</td>
                    <td>{scopeText(inv)}</td>
                    <td>
                      <StatusBadge status={inv.expired ? 'expired' : inv.status} />
                    </td>
                    <td>{formatDate(inv.expiresAt)}</td>
                    {canManage ? (
                      <td className="row-actions">
                        {inv.status === 'pending' && canAssign(actor, inv) ? (
                          <button type="button" disabled={busy} onClick={() => void revoke(inv)}>
                            Revoke
                          </button>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </>
      ) : null}
    </>
  );
}

/**
 * The new invitation's link, shown once (only its hash is stored): copy it, or send it on
 * WhatsApp with the owner's message (D-227). Says whether the email went out.
 */
function InvitationLink({
  created,
  restaurantName,
}: {
  created: InvitationCreatedDto;
  restaurantName: string;
}) {
  const { invitation, acceptUrl, emailed } = created;
  const whatsapp = invitation.phoneE164
    ? invitationWhatsApp({
        name: invitation.name,
        restaurantName,
        roleLabel: ROLE_LABELS[invitation.role],
        acceptUrl,
        phoneE164: invitation.phoneE164,
      })
    : null;
  let emailNote: string | null = null;
  if (emailed === 'sent') emailNote = `We also emailed it to ${invitation.email ?? ''}.`;
  else if (emailed === 'failed') emailNote = 'The email could not be sent; share the link instead.';
  else if (emailed === 'not_configured') emailNote = 'Email is not set up yet; share the link.';

  return (
    <div className="panel">
      <h2>Invitation link</h2>
      <p>
        Send this link to {invitation.name}. It is shown only once and works for 7 days.
        {emailNote ? ` ${emailNote}` : ''}
      </p>
      <div className="copy-row">
        <input
          readOnly
          value={acceptUrl}
          aria-label="Invitation link"
          onFocus={(e) => e.target.select()}
        />
        <CopyButton text={acceptUrl} />
        {whatsapp ? (
          <button
            type="button"
            className="button whatsapp-button"
            onClick={() => window.open(whatsapp.url, '_blank', 'noopener,noreferrer')}
          >
            Send WhatsApp
          </button>
        ) : null}
      </div>
    </div>
  );
}

function roleOptions(actor: RoleScope) {
  return ASSIGNABLE_ROLES[actor.role].map((r) => [r, ROLE_LABELS[r]] as const);
}

function InviteForm({
  actor,
  branches,
  onInvited,
  onCancel,
}: {
  actor: RoleScope;
  branches: BranchDto[];
  onInvited: (result: InvitationCreatedDto) => void;
  onCancel: () => void;
}) {
  const options = roleOptions(actor);
  const [values, setValues] = useState({
    name: '',
    phone: '',
    email: '',
    role: (options[0]?.[0] ?? 'waiter') as MembershipRole,
    allBranches: false,
    branchIds: [] as string[],
  });
  const start = useRef(values);
  const { busy, errors, message, submit } = useSubmit();
  const formId = useId();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    await submit(inviteMemberSchema, values, async (input) => {
      onInvited(await api.post<InvitationCreatedDto>('/tenant/members/invitations', input));
    });
  }

  return (
    <Dialog
      title="Invite staff"
      dirty={values !== start.current}
      onClose={onCancel}
      footer={
        <>
          <button type="button" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form={formId} className="primary" disabled={busy}>
            {busy ? 'Creating…' : 'Create invitation'}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} noValidate>
        <Alert>{message}</Alert>
        <TextField
          label="Name"
          autoComplete="off"
          value={values.name}
          error={errors.name}
          onChange={(e) => setValues({ ...values, name: e.target.value })}
        />
        <TextField
          label="Mobile number"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          hint="For sending the invitation on WhatsApp"
          value={values.phone}
          error={errors.phone}
          onChange={(e) => setValues({ ...values, phone: e.target.value })}
        />
        <TextField
          label="Email (optional)"
          type="email"
          autoComplete="off"
          hint="If given, we also email the invitation"
          value={values.email}
          error={errors.email}
          onChange={(e) => setValues({ ...values, email: e.target.value })}
        />
        <SelectField
          label="Role"
          value={values.role}
          error={errors.role}
          options={options}
          onChange={(e) => setValues({ ...values, role: e.target.value as MembershipRole })}
        />
        <ScopePicker
          branches={branches}
          allBranches={values.allBranches}
          branchIds={values.branchIds}
          allowAll={actor.allBranches}
          error={errors.branchIds ?? errors.allBranches}
          onChange={(scope) => setValues({ ...values, ...scope })}
        />
      </form>
    </Dialog>
  );
}

function MemberForm({
  member,
  actor,
  branches,
  onSaved,
  onCancel,
}: {
  member: MemberDto;
  actor: RoleScope;
  branches: BranchDto[];
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState({
    role: member.role,
    allBranches: member.allBranches,
    branchIds: member.branchIds,
  });
  const start = useRef(values);
  const { busy, errors, message, submit } = useSubmit();
  const formId = useId();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    await submit(updateMemberSchema, values, async (input) => {
      await api.patch(`/tenant/members/${member.membershipId}`, input);
      onSaved();
    });
  }

  return (
    <Dialog
      title={`Edit ${member.displayName}`}
      dirty={values !== start.current}
      onClose={onCancel}
      footer={
        <>
          <button type="button" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form={formId} className="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} noValidate>
        <Alert>{message}</Alert>
        <SelectField
          label="Role"
          value={values.role}
          error={errors.role}
          options={roleOptions(actor)}
          onChange={(e) => setValues({ ...values, role: e.target.value as MembershipRole })}
        />
        <ScopePicker
          branches={branches}
          allBranches={values.allBranches}
          branchIds={values.branchIds}
          allowAll={actor.allBranches}
          error={errors.branchIds}
          onChange={(scope) => setValues({ ...values, ...scope })}
        />
      </form>
    </Dialog>
  );
}
