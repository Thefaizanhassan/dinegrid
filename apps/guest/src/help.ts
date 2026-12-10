import type { AssistanceKind, GuestAssistanceDto } from '@dinegrid/shared';

/** What the guest sees on the button for each kind of help (Task 3.4). */
export const HELP_BUTTON_TEXT: Record<AssistanceKind, string> = {
  call_waiter: 'Call a waiter',
  bill: 'Ask for the bill',
};

/** The state of a request at the table, in the guest's words. */
export function helpStatusText(request: Pick<GuestAssistanceDto, 'kind' | 'status'>): string {
  const what = request.kind === 'bill' ? 'Bill requested' : 'Waiter called';
  switch (request.status) {
    case 'open':
      return `${what}. Someone will be with you shortly.`;
    case 'acknowledged':
      return request.kind === 'bill'
        ? 'Bill requested. A waiter is bringing it.'
        : 'A waiter is on the way.';
    case 'resolved':
      return 'Done.';
    case 'cancelled':
      return 'Cancelled.';
  }
}

/** The open request of a kind at the table, if any (the server keeps at most one). */
export function openOf(
  requests: GuestAssistanceDto[],
  kind: AssistanceKind,
): GuestAssistanceDto | undefined {
  return requests.find(
    (r) => r.kind === kind && (r.status === 'open' || r.status === 'acknowledged'),
  );
}
