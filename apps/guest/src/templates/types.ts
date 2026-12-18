import type { GuestDesign, OutletMenuDto, PublicTableDto } from '@dinegrid/shared';
import type { ComponentType } from 'react';
import type { MenuCategory, MenuItem } from '../menu';

/**
 * A guest-menu template is a set of views over the same data (D-208): it decides how the
 * header, section links, dishes and basket bar look, never what they hold or do. Menu
 * search, the dish sheet, joining, ordering, help and bills are shared by every template.
 */

export type HeaderProps = {
  restaurant: PublicTableDto['restaurant'];
  branch: PublicTableDto['branch'];
  table: PublicTableDto['table'];
  design: GuestDesign;
  menu: OutletMenuDto;
};

export type NavProps = {
  sections: Pick<MenuCategory, 'id' | 'name'>[];
  /** The section on screen now, for the current link. */
  active: string | null;
  table: PublicTableDto['table'];
  design: GuestDesign;
};

export type SectionProps = {
  section: MenuCategory;
  /** Position of the section in the menu shown (0-based), for numbered templates. */
  index: number;
  design: GuestDesign;
  /** How many of each dish (by item id) are in the guest's basket. */
  counts: ReadonlyMap<string, number>;
  onOpen: (item: MenuItem) => void;
};

export type CartBarProps = {
  count: number;
  /** "₹850", or '' while a line cannot be priced. */
  total: string;
  onOpen: () => void;
};

export type TemplateView = {
  /** Must contain the restaurant's name as the page's h1 and the text "Table <code>". */
  Header: ComponentType<HeaderProps>;
  /** Links to each section (`#section-<id>`). */
  Nav: ComponentType<NavProps>;
  /** The dishes of one section; each dish is a button that opens the dish sheet. */
  Section: ComponentType<SectionProps>;
  /** The basket button; its accessible name starts "View order · N items". */
  CartBar: ComponentType<CartBarProps>;
  searchPlaceholder: string;
};

/** "View order · 2 items · ₹462": the basket button's accessible name in every template. */
export function cartLabel(count: number, total: string) {
  return `View order · ${count} ${count === 1 ? 'item' : 'items'}${total ? ` · ${total}` : ''}`;
}
