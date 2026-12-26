import type { BranchDto } from '@dinegrid/shared';

/**
 * The outlet a person last worked in, so moving between pages does not ask again. Kept per
 * person and restaurant: first for this tab (two tabs can work in two outlets), then on the
 * device for the next visit. It only pre-selects: the server still decides what may be seen.
 */
export type RememberedOutlet = { id: string; label: string; many: boolean };

type Store = Pick<Storage, 'getItem' | 'setItem'>;

const key = (who: string) => `dinegrid:outlet:${who}`;

export function outletLabel(b: Pick<BranchDto, 'name' | 'code'>): string {
  return `${b.name} (${b.code})`;
}

function stores(): Store[] {
  const found: Store[] = [];
  // Reading either property can throw when the browser blocks storage.
  for (const pick of [() => window.sessionStorage, () => window.localStorage]) {
    try {
      found.push(pick());
    } catch {
      // Without storage the outlet is asked for again, as before.
    }
  }
  return found;
}

export function recallOutlet(who: string, from: Store[] = stores()): RememberedOutlet | null {
  for (const store of from) {
    try {
      const value = JSON.parse(store.getItem(key(who)) ?? 'null') as RememberedOutlet | null;
      if (value && typeof value.id === 'string' && typeof value.label === 'string') return value;
    } catch {
      // An unreadable entry is the same as none.
    }
  }
  return null;
}

export function rememberOutlet(
  who: string,
  outlet: RememberedOutlet,
  to: Store[] = stores(),
): void {
  for (const store of to) {
    try {
      store.setItem(key(who), JSON.stringify(outlet));
    } catch {
      // A full or blocked store only means asking again.
    }
  }
}

/**
 * Which outlet a page opens: the one in the address, else the remembered one, else the only
 * one. An address naming an outlet this person cannot see chooses nothing: they pick.
 */
export function chooseOutlet<T extends { id: string }>(
  branches: readonly T[],
  requested: string | null,
  remembered: string | null,
): T | undefined {
  if (branches.length === 1) return branches[0];
  return branches.find((b) => b.id === (requested ?? remembered));
}
