import {
  ITEM_AVAILABILITY,
  type BranchDto,
  type ItemAvailability,
  type MenuCatalogueDto,
  type MenuItemDto,
} from '@dinegrid/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { FoodMark } from '../components/FoodMark';
import { useOutlet } from '../components/OutletPicker';
import { Alert, Loading, PageHeader, SelectField } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useLoad } from '../lib/hooks';
import { AVAILABILITY_LABELS, priceSummary } from '../lib/menu';

function stateIn(item: MenuItemDto, branchId: string): ItemAvailability {
  return item.outlets.find((o) => o.branchId === branchId)?.availability ?? 'available';
}

/**
 * Which items one outlet sells today (Task 2.5): available, sold out (shown greyed out to
 * guests) or not sold here (not shown). Each change is saved at once.
 */
export function MenuAvailabilityPage() {
  const { branch, picker } = useOutlet();
  return (
    <>
      <PageHeader title="Menu availability">
        <Link className="button" to="/menu">
          Back to the menu
        </Link>
      </PageHeader>
      {picker}
      {branch ? <OutletAvailability key={branch.id} branch={branch} /> : null}
    </>
  );
}

function OutletAvailability({ branch }: { branch: BranchDto }) {
  const menu = useLoad(
    (signal) => api.get<MenuCatalogueDto>('/tenant/menu?status=active', signal),
    [],
  );
  const [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  async function change(item: MenuItemDto, availability: ItemAvailability) {
    setSaving(item.id);
    setMessage(null);
    try {
      const res = await api.put<{ item: MenuItemDto }>(
        `/tenant/branches/${branch.id}/menu/items/${item.id}/availability`,
        { availability },
      );
      menu.setData((data) =>
        data
          ? { ...data, items: data.items.map((i) => (i.id === res.item.id ? res.item : i)) }
          : data,
      );
      setMessage({
        kind: 'success',
        text: `${item.name}: ${AVAILABILITY_LABELS[availability].toLowerCase()} at ${branch.name}.`,
      });
    } catch (error) {
      setMessage({ kind: 'error', text: errorMessage(error) });
    } finally {
      setSaving(null);
    }
  }

  if (menu.loading && !menu.data) return <Loading />;
  if (menu.error || !menu.data) return <Alert>{menu.error ?? 'Could not load the menu.'}</Alert>;

  const items = menu.data.items;
  const counts = ITEM_AVAILABILITY.map(
    (state) => [state, items.filter((i) => stateIn(i, branch.id) === state).length] as const,
  );

  return (
    <>
      <p className="muted">
        {counts.map(([state, n]) => `${AVAILABILITY_LABELS[state]}: ${n}`).join(' · ')}
      </p>
      {message ? <Alert kind={message.kind}>{message.text}</Alert> : null}
      {items.length === 0 ? <p className="empty">The menu has no items yet.</p> : null}
      {menu.data.categories.map((c) => {
        const inCategory = items.filter((i) => i.categoryId === c.id);
        if (inCategory.length === 0) return null;
        return (
          <section key={c.id} className="menu-category">
            <h2>{c.name}</h2>
            <table className="table table--fixed table--stack">
              <colgroup>
                <col />
                <col className="col-prices--wide" />
                <col className="col-choice" />
              </colgroup>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Prices</th>
                  <th aria-label={`Availability at ${branch.name}`}>Availability</th>
                </tr>
              </thead>
              <tbody>
                {inCategory.map((item) => {
                  const state = stateIn(item, branch.id);
                  return (
                    <tr key={item.id} className={state === 'available' ? '' : 'row--muted'}>
                      <td>
                        <FoodMark type={item.foodType} /> {item.name}
                      </td>
                      <td className="small">{priceSummary(item.variants)}</td>
                      <td className="label-hidden">
                        <SelectField
                          label={`Availability of ${item.name}`}
                          value={state}
                          disabled={saving !== null}
                          options={ITEM_AVAILABILITY.map(
                            (s) => [s, AVAILABILITY_LABELS[s]] as const,
                          )}
                          onChange={(e) => void change(item, e.target.value as ItemAvailability)}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        );
      })}
    </>
  );
}
