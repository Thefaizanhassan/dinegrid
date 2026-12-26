# DineGrid — design principles and component standards

How screens in the console (`apps/console`) and the guest app (`apps/guest`) are built. Colours, type, logo and wording are in [docs/brand-guidelines.md](docs/brand-guidelines.md); what was found and fixed in the December 2026 review is in [docs/ui-ux-audit.md](docs/ui-ux-audit.md).

## 1. Principles

1. **The work comes first.** Staff use these screens hundreds of times in a shift, often on a phone, with one hand and a queue. The next action is in view and in reach.
2. **Nothing moves under a finger.** New data never pushes a button away. Space is kept before content arrives, and a refresh does not touch the layout.
3. **Say what happened, where the person is looking.** Every action answers in view, in words that state the result.
4. **Keep what people have.** The chosen outlet, a half-filled form, a basket and an open bill survive a page change, a refresh and a lost connection, or the person is asked first.
5. **Motion explains a change, or is not there.** Work done all day long is instant.
6. **One pattern for one job.** Use the shared component. If it does not fit, improve it for every page.

## 2. Tokens

All in `:root` of `apps/console/src/styles.css`. Use the token, not a value.

| What | Tokens |
|---|---|
| Radius | `--radius-xs` 6 (badges), `--radius-sm` and `--radius` 8 (inputs, buttons), `--radius-md` 12 (cards), `--radius-lg` 16 (panels), `--radius-xl` 20 (marketing) |
| Type | `--text-2xs` to `--text-4xl`; the root is 15 px, and inputs are 16 px on touch so phones do not zoom |
| Motion | `--ease`, `--fast` 140 ms, `--base` 220 ms |
| Layers | `--z-sticky`, `--z-topbar`, `--z-scrim`, `--z-drawer`, `--z-popover`, `--z-toast`, `--z-skip`. Dialogs use the browser's top layer |
| Touch | `--tap` 44 px, the smallest target on a touch screen |
| Widths | 900, 760 and 640 px. Grids use `minmax(min(100%, N), 1fr)` so they fit 320 px |

`home.css` loads before `styles.css` (both in `main.tsx`), because the 3D floor uses rules from both and `styles.css` has the last word.

## 3. Shared components (console)

| Job | Use | Standard |
|---|---|---|
| Dialog | `components/Dialog.tsx` | Native `<dialog>`. Focus goes in and returns to the opener. Actions sit in the `footer`, always in reach. Pass `dirty` when something was typed |
| Confirmation | `confirmAction()` | For anything that cannot be undone. The title asks, the button names the act, the safe answer has focus. Never `window.confirm` |
| Result of an action | `toast` in `lib/toasts.ts` | Success goes away by itself, an error stays until it is closed or the page changes. Pages that are scanned or printed call `useClearView()` |
| Something that stays true | `Alert` | Warnings, form errors, notes about access |
| Loading | `useLoad(…, { of })` and `LoadState` | `of` names what the data belongs to: when it changes (another outlet), old data goes at once. A refresh keeps the old data and shows the thin bar |
| Refresh | `RefreshButton`, `LiveStatus` | Always in the header, also before an outlet is chosen, so the header keeps its size. Pressing *Live* explains it |
| A few views | `Segmented` | Scrolls sideways on phones, never wraps |
| Search in a list | `FilterSearch` | Filters what is loaded as the person types, and names what was not found |
| Long lists | `usePages` | A page at a time, with a button for the next |
| Unsaved work | `useUnsavedWork(dirty)` | Asks on leaving, reloading and closing |
| A thing with many sides (a restaurant) | `Segmented` as tabs, kept in `?tab=` | One tab per job. What cannot be undone has its own section at the end of the first tab |
| People, outlets, providers with one action | `ul.row-list` | Name and detail on the left, the action on the right; it moves below on a narrow phone |
| Something that waits for a person | `.callout` | One sentence and the button that leads to it, above the page's content |
| A price before a discount | `WasPrice` with `planPriceFor` | Struck through, with "Usual price" for screen readers. Never compute a plan's price in a page |
| Page title | `useTitle`, `PageHeader` | One `h1`. The tab reads "Page · DineGrid". Focus and scroll go to the top on a new page |
| Outlet | `OutletPicker` | In the address and remembered on the device |

## 4. Guest app

- `Sheet.tsx` is the only sheet: a native dialog that rises from the bottom, with its main button pinned at the foot. A tap outside or Escape closes it, and focus goes back.
- The first load shows an outline of the menu. A failed load offers **Try again**.
- A choice that is not possible is disabled and stays visible (a group that has reached its maximum), never ignored without a word.
- A tab keeps its scroll position. Opening one moves focus to it.
- The banner reserves a 3:1 shape. Other shapes work, and settle when the picture loads.
- Restaurants choose colours and one of four templates: check a change in all four.

## 5. Motion

| What | Rule |
|---|---|
| Moving between pages, refreshing, keyboard actions | No motion |
| Button press | `scale(0.97)`, 140 ms |
| Dialog, sheet, drawer, toast | Transition on `transform` and `opacity`, at most 300 ms, quicker on the way out |
| Hover | Only inside `@media (hover: hover) and (pointer: fine)` |
| Never | `transition: all`, moving `width`, `height`, `top` or `margin`, endless motion on a work screen |
| `prefers-reduced-motion` | Movement off everywhere |

The public home page may use longer entrances (see the brand guide). The other public pages have none.

## 6. Touch and phones

- Targets are at least 44 px. Where a control must look smaller, its touch area is extended with `::after`.
- No grey flash on tap. Each control has its own pressed state.
- Full-height layouts use `100dvh`. Bars at the edge add `env(safe-area-inset-*)`.
- Panels that scroll use `overscroll-behavior: contain`. The page behind an open dialog does not scroll.
- Zoom is never disabled.

## 7. Accessibility

- Text meets WCAG AA. Colour never carries a meaning alone.
- Every control has a name, focus is always visible, and *Skip to content* is the first stop.
- A closed drawer cannot be reached with the keyboard. An open one holds the focus.
- Results are announced: toasts and loading use a live region, errors use `role="alert"`. Live data never takes focus.

## 8. Access

The interface shows what a role may use, and the server decides. A page a role cannot open says so, names who can help and gives a way on. A page a role may only read has no save button.

## 9. Numbers

Rupees in the Indian grouping (₹20,02,677.00). Charts and small tiles shorten: ₹47.6k, ₹12.3 lakh, ₹9 crore. Never "M". Counts agree with their noun.

## 10. Before a change is finished

1. Look at it at 320, 390, 820 and 1440 px, as each role that uses it.
2. Try long names, no items, one item and very many, a slow network and a failed request.
3. Use it with the keyboard alone.
4. Run `pnpm check`, `pnpm build` and `pnpm e2e`.
