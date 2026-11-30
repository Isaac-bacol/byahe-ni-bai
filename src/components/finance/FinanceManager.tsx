import React, { useState } from 'react';
import { PageHeader } from '../common/PageHeader';
import { FuelCostCalculator } from './FuelCostCalculator';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';

interface Props {
  onBack?: () => void;
}

const peso = (n: number) =>
  new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 0 }).format(n || 0);

const SUBTITLE = {
  motorist: 'Your allowance and fuel spending',
  habal_habal: "Today's fares, costs and take-home",
  tricycle: "Today's fares, boundary and take-home",
  admin: 'Estimate what a trip will cost',
};

const Rows: React.FC<{ rows: [string, string][] }> = ({ rows }) => (
  <dl className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
    {rows.map(([label, value]) => (
      <div key={label} className="flex items-baseline justify-between gap-3 py-2 text-[15px]">
        <dt className="text-muted">{label}</dt>
        <dd className="font-semibold tabular-nums">{value}</dd>
      </div>
    ))}
  </dl>
);

export const FinanceManager: React.FC<Props> = ({ onBack }) => {
  const { userType } = useAuth();
  const { financialSummary: sum, userAllowance, updateAllowance, userTrips, userFuelPurchases } = useData();

  // null while the budget is not being edited
  const [budgetInput, setBudgetInput] = useState<string | null>(null);

  const saveBudget = (e: React.FormEvent) => {
    e.preventDefault();
    updateAllowance(Number(budgetInput));
    setBudgetInput(null);
  };

  const used = Math.min(100, Math.round((sum.allowanceUsed / (sum.allowanceBudget || 1)) * 100));
  const barColor = used > 85 ? 'bg-pin' : used > 60 ? 'bg-amber-500' : 'bg-sign';

  const tricycle = userType === 'tricycle';
  const net = tricycle ? sum.tricycleNetEarnings : sum.netEarnings;
  const driverRows: [string, string][] = tricycle
    ? [
        ['Fares collected', peso(sum.tricycleFares)],
        ['Fuel', `−${peso(sum.tricycleFuel)}`],
        ['Boundary', `−${peso(sum.boundaryExpenses)}`],
        ['Other costs', `−${peso(sum.tricycleOtherExpenses)}`],
      ]
    : [
        ['Fares collected', peso(sum.totalFares)],
        ['Fuel', `−${peso(sum.fuelExpenses)}`],
        ['Other costs', `−${peso(sum.otherExpenses)}`],
      ];

  return (
    <div className="space-y-4 pb-20 lg:pb-6 text-ink dark:text-slate-100">
      <PageHeader title="Finances" subtitle={SUBTITLE[userType ?? 'motorist']} onBack={onBack} />

      {userType === 'motorist' && (
        <section aria-label="Allowance" className="glass-panel rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-sm text-muted">Allowance left this month</p>
              <p className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="font-sign text-[42px] leading-none font-extrabold">{peso(sum.allowanceRemaining)}</span>
                <span className="text-sm text-muted">of {peso(sum.allowanceBudget)}</span>
              </p>
            </div>
            {budgetInput === null && (
              <button type="button" onClick={() => setBudgetInput(String(userAllowance?.amount || 3000))} className="btn btn-secondary">
                Edit budget
              </button>
            )}
          </div>

          {budgetInput !== null && (
            <form onSubmit={saveBudget} className="mt-4 flex flex-wrap items-end gap-2">
              <label className="flex-1 min-w-[160px] text-sm text-muted">
                Monthly budget (₱)
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  required
                  autoFocus
                  value={budgetInput}
                  onChange={e => setBudgetInput(e.target.value)}
                  className="glass-input mt-1.5 w-full px-3.5 font-semibold"
                />
              </label>
              <button type="submit" className="btn btn-primary">
                Save
              </button>
              <button type="button" onClick={() => setBudgetInput(null)} className="btn btn-secondary">
                Cancel
              </button>
            </form>
          )}

          <div
            className="mt-5 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
            role="progressbar"
            aria-label="Allowance used"
            aria-valuenow={used}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className={`h-full rounded-full ${barColor}`} style={{ width: `${used}%` }} />
          </div>
          <p className={`mt-2 text-sm ${used > 85 ? 'font-medium text-red-600 dark:text-red-400' : 'text-muted'}`}>{used}% used</p>

          <Rows
            rows={[
              ['Fuel receipts', peso(userFuelPurchases.reduce((a, f) => a + (Number(f.total_cost) || 0), 0))],
              ['Fuel from trips', peso(userTrips.reduce((a, t) => a + (Number(t.fuel_cost) || 0), 0))],
              ['Counted as spent', peso(sum.allowanceUsed)],
            ]}
          />
          <p className="mt-2 text-sm text-muted">Only the larger fuel total is counted, so the same fuel isn't counted twice.</p>
        </section>
      )}

      {(userType === 'habal_habal' || tricycle) && (
        <section aria-label="Take-home today" className="glass-panel rounded-2xl p-5 sm:p-6">
          <p className="text-sm text-muted">Take-home today</p>
          <p className={`mt-2 font-sign text-[42px] leading-none font-extrabold ${net < 0 ? 'text-red-600 dark:text-red-400' : 'text-sign dark:text-emerald-400'}`}>
            {peso(net)}
          </p>
          <Rows rows={driverRows} />
        </section>
      )}

      <FuelCostCalculator />
    </div>
  );
};
