/**
 * Keeps a slow read from undoing something newer. A live update can start a read just
 * before the guest sends something; the answer to that read then arrives last, although it
 * describes the table as it was before (D-244). Call `changed()` whenever newer state was
 * put on the screen: a read that was under way is thrown away and made again.
 */
export class Freshness {
  private changes = 0;

  changed() {
    this.changes += 1;
  }

  async read<T>(get: () => Promise<T>): Promise<T> {
    for (;;) {
      const before = this.changes;
      const value = await get();
      if (before === this.changes) return value;
    }
  }
}
