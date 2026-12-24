import {
  FOOD_COST_DAYS_MAX,
  formatFoodCost,
  formatQuantity,
  istDayKey,
  monthStartIst,
  type BranchDto,
  type FoodCostDto,
} from '@dinegrid/shared';
import { useState } from 'react';
import { Alert, Loading, Section, TextField } from '../../components/ui';
import { api } from '../../lib/api';
import { formatInr } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { FoodCost, gated, PlanGate } from './shared';

/** What dishes sold should have used against what left the shelves (Task 5.6). */
export function FoodCostReport({ branch }: { branch: BranchDto }) {
  const today = istDayKey(Date.now());
  const [from, setFrom] = useState(istDayKey(monthStartIst(Date.now())));
  const [to, setTo] = useState(today);
  const data = useLoad(
    (signal) =>
      gated(
        api.get<FoodCostDto>(
          `/tenant/branches/${branch.id}/food-cost?from=${from}&to=${to}`,
          signal,
        ),
      ),
    [from, to],
  );
  if (data.data === null) return <PlanGate />;
  const report = data.data;

  return (
    <>
      <div className="inline-form food-cost-period">
        <TextField
          label="From"
          type="date"
          value={from}
          max={to}
          onChange={(e) => e.target.value && setFrom(e.target.value)}
        />
        <TextField
          label="To"
          type="date"
          value={to}
          min={from}
          max={today}
          hint={`At most ${FOOD_COST_DAYS_MAX} days`}
          onChange={(e) => e.target.value && setTo(e.target.value)}
        />
      </div>
      {data.error ? <Alert>{data.error}</Alert> : null}
      {data.loading && !report ? <Loading /> : null}
      {report && !data.error ? <Report report={report} branch={branch} /> : null}
    </>
  );
}

function Report({ report: r, branch }: { report: FoodCostDto; branch: BranchDto }) {
  const money = r.salesMinor !== null;
  const share = (bps: number | null) =>
    bps === null ? undefined : `${formatFoodCost(bps)} of sales with a recipe`;
  const stats = [
    ...(r.salesMinor !== null
      ? [
          {
            label: 'Sales before tax',
            value: formatInr(r.salesMinor),
            note: `${formatInr(r.recipeSalesMinor ?? 0)} from dishes with a recipe`,
          },
        ]
      : []),
    {
      label: 'Expected food cost',
      value: formatInr(r.expectedCostMinor),
      note: share(r.expectedBps),
    },
    { label: 'Actual food cost', value: formatInr(r.actualCostMinor), note: share(r.actualBps) },
    { label: 'Wasted', value: formatInr(r.wastageCostMinor), note: undefined },
  ];
  return (
    <>
      <div className="stats food-cost-stats">
        {stats.map((s) => (
          <div className="stat" key={s.label}>
            <span className="stat__label">{s.label}</span>
            <strong className="stat__value">{s.value}</strong>
            {s.note ? <span className="stat__note">{s.note}</span> : null}
          </div>
        ))}
      </div>
      <Section
        title="By ingredient"
        description="Expected is what recipes say the dishes sold used. Actual is known once the ingredient is counted in the period; the difference is waste, over-portioning, theft or a wrong recipe."
      >
        {r.ingredients.length === 0 ? (
          <p className="empty">Nothing moved at {branch.name} in this period.</p>
        ) : (
          <table className="table table--stack">
            <thead>
              <tr>
                <th>Ingredient</th>
                <th className="num">Expected</th>
                <th className="num">Actual</th>
                <th className="num">Wasted</th>
                <th className="num">Difference</th>
                <th className="num">Costs</th>
              </tr>
            </thead>
            <tbody>
              {r.ingredients.map(({ ingredient: i, ...f }) => (
                <tr key={i.id}>
                  <td>
                    <strong>{i.name}</strong>
                    <span className="small muted recipe-summary">
                      {formatQuantity(f.openingQuantity, i.unit)} +{' '}
                      {formatQuantity(f.addedQuantity, i.unit)} added →{' '}
                      {formatQuantity(f.closingQuantity, i.unit)}
                    </span>
                  </td>
                  <td className="num">{formatQuantity(f.expectedQuantity, i.unit)}</td>
                  <td className="num">
                    {f.actualQuantity === null
                      ? 'Not counted'
                      : formatQuantity(f.actualQuantity, i.unit)}
                  </td>
                  <td className="num">{formatQuantity(f.wastageQuantity, i.unit)}</td>
                  <td className="num">
                    {f.varianceQuantity === null
                      ? '—'
                      : `${f.varianceQuantity > 0 ? '+' : ''}${formatQuantity(f.varianceQuantity, i.unit)}`}
                  </td>
                  <td className="num">
                    {f.varianceMinor === null ? '—' : formatInr(f.varianceMinor)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      <Section
        title="By dish"
        description="Confirmed orders at menu or platform prices, before tax and bill discounts, with each ingredient at its cost that day."
      >
        {r.dishes.length === 0 ? (
          <p className="empty">Nothing sold in this period.</p>
        ) : (
          <table className="table table--stack">
            <thead>
              <tr>
                <th>Dish</th>
                <th className="num">Sold</th>
                {money ? <th className="num">Sales</th> : null}
                <th className="num">Food cost</th>
                {money ? <th className="num">Share</th> : null}
              </tr>
            </thead>
            <tbody>
              {r.dishes.map((d) => (
                <tr key={d.key}>
                  <td>
                    {d.name} · {d.variantName}
                  </td>
                  <td className="num">{d.quantity}</td>
                  {money ? <td className="num">{formatInr(d.salesMinor ?? 0)}</td> : null}
                  <td className="num">
                    {d.costMinor === null ? 'No recipe' : formatInr(d.costMinor)}
                    {d.costMinor !== null && d.recipeQuantity < d.quantity ? (
                      <span className="small muted recipe-summary">
                        for {d.recipeQuantity} of {d.quantity}, sold with a recipe
                      </span>
                    ) : null}
                  </td>
                  {money ? (
                    <td className="num">
                      <FoodCost bps={d.foodCostBps} />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
    </>
  );
}
