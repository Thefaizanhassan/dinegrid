/**
 * Phones show `table.table--stack` rows as cards, one labelled line per cell (styles.css).
 * The label is the column heading, copied onto each cell as `data-label` here so pages
 * do not repeat their headings. Purely presentational: React never sets `data-label`,
 * so re-renders leave it alone, and a cell whose heading is empty (an actions column)
 * gets no label.
 */
export function labelStackedCells(root: ParentNode): void {
  for (const table of root.querySelectorAll<HTMLTableElement>('table.table--stack')) {
    const headings = [...table.querySelectorAll('thead th')].map(
      (th) => th.textContent?.trim() ?? '',
    );
    for (const row of table.tBodies[0]?.rows ?? []) {
      [...row.cells].forEach((cell, i) => {
        const label = headings[i] ?? '';
        if (cell.dataset.label !== label) cell.dataset.label = label;
      });
    }
  }
}

/** Keeps labels current as pages render and update. Call once at start-up. */
export function watchStackedTables(): void {
  let queued = false;
  const run = () => {
    queued = false;
    labelStackedCells(document);
  };
  new MutationObserver(() => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(run);
    }
  }).observe(document.body, { childList: true, subtree: true });
  run();
}
