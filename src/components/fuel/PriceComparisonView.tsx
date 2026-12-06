import React, { useMemo } from 'react';
import {
  ExternalLink,
  TrendingUp,
  TrendingDown,
  RotateCcw,
  ShieldCheck,
  Clock,
  Fuel,
} from 'lucide-react';
import { PageHeader } from '../common/PageHeader';
import { useFuelPriceFeed } from '../../lib/fuelPriceSync';

interface Props {
  onOpenWhatsNew?: () => void;
  onBack?: () => void;
}

export const PriceComparisonView: React.FC<Props> = ({ onOpenWhatsNew, onBack }) => {
  const { feed, advisories, isSyncing, refreshFeed } = useFuelPriceFeed();
  const weeklyAdvisory = advisories[0];

  const handleRefresh = () => {
    refreshFeed();
  };

  // Compute lowest price per primary fuel grade across brands
  const lowestRates = useMemo(() => {
    const minOf = (getter: (b: (typeof feed.brands)[number]) => number | null) => {
      const vals = feed.brands.map(getter).filter((v): v is number => v !== null);
      return vals.length > 0 ? Math.min(...vals) : null;
    };
    return {
      ron91: minOf(b => b.ron91),
      ron95: minOf(b => b.ron95),
      diesel: minOf(b => b.diesel),
      kerosene: minOf(b => b.kerosene),
    };
  }, [feed.brands]);

  const areaLabel = feed.area === 'the Philippines' || !feed.area ? 'Philippine' : feed.area;
  const fuelCards = [
    {
      label: 'Gasoline (RON 91)',
      price: feed.gasoline.price,
      change: feed.gasoline.change,
      changeText: feed.gasoline.changeText,
      direction: feed.gasoline.direction,
      rangeText: feed.gasoline.rangeText || `${areaLabel} avg`,
      url: 'https://www.fuelprice.ph/gasoline-price-philippines',
    },
    {
      label: 'Diesel',
      price: feed.diesel.price,
      change: feed.diesel.change,
      changeText: feed.diesel.changeText,
      direction: feed.diesel.direction,
      rangeText: feed.diesel.rangeText || `${areaLabel} avg`,
      url: 'https://www.fuelprice.ph/diesel-price-philippines',
    },
    {
      label: 'Premium 95',
      price: feed.premium95.price,
      change: feed.premium95.change,
      changeText: feed.premium95.changeText,
      direction: feed.premium95.direction,
      rangeText: `RON 95 · ${areaLabel} avg`,
      url: 'https://www.fuelprice.ph/gasoline-price-philippines',
    },
    {
      label: 'Kerosene',
      price: feed.kerosene.price,
      change: feed.kerosene.change,
      changeText: feed.kerosene.changeText,
      direction: feed.kerosene.direction,
      rangeText: feed.kerosene.rangeText || `${areaLabel} avg`,
      url: 'https://www.fuelprice.ph/kerosene-price-philippines',
    },
  ];

  return (
    <div className="space-y-4 pb-20 lg:pb-8">
      {onBack && <PageHeader title="Fuel prices" subtitle="Weekly pump prices from fuelprice.ph" onBack={onBack} />}

      {/* 1. Weekly advisory */}
      <section className="glass-panel rounded-2xl p-5 sm:p-6">
        <p className="text-sm text-muted">
          {feed.effectiveDateDisplay}, {feed.nextWeek.badge}
        </p>
        <h2 className="text-lg font-bold mt-1 text-ink dark:text-white">{weeklyAdvisory?.title}</h2>
        <p className="text-sm leading-6 mt-1 text-slate-700 dark:text-slate-300">
          {feed.nextWeek.headline}: {feed.nextWeek.details}
        </p>
        {onOpenWhatsNew && (
          <button type="button" onClick={onOpenWhatsNew} className="btn btn-secondary mt-4">
            Read the full update
          </button>
        )}
      </section>

      {/* 2. This week's prices */}
      <div className="glass-panel rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-ink dark:text-white">This week's pump prices</h2>
            <p className="text-sm text-muted">
              {feed.isLiveSynced ? 'Updated from' : 'Saved estimate based on'} fuelprice.ph ({areaLabel} average), effective {feed.effectiveDateDisplay}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={handleRefresh} disabled={isSyncing} className="btn btn-secondary">
              <RotateCcw className={`size-4 ${isSyncing ? 'animate-spin' : ''}`} /> {isSyncing ? 'Updating' : 'Update prices'}
            </button>
            <a href="https://www.fuelprice.ph" target="_blank" rel="noopener noreferrer" className="btn btn-secondary">
              fuelprice.ph <ExternalLink className="size-4" />
            </a>
          </div>
        </div>

        {/* 4 Live Fuel Price Summary Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {fuelCards.map((card) => {
            const isDown = card.direction === 'down';
            const isUp = card.direction === 'up';
            return (
              <a
                key={card.label}
                href={card.url}
                target="_blank"
                rel="noopener noreferrer"
                className="glass-panel-subtle glass-panel-interactive rounded-xl p-3.5 flex flex-col justify-between space-y-2 border border-white/25 dark:border-white/10"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-bold text-muted dark:text-slate-300 truncate">
                    {card.label}
                  </span>
                  {isDown ? (
                    <TrendingDown className="w-4 h-4 text-emerald-500 shrink-0" />
                  ) : isUp ? (
                    <TrendingUp className="w-4 h-4 text-red-500 shrink-0" />
                  ) : (
                    <Fuel className="w-4 h-4 text-blue-500 shrink-0" />
                  )}
                </div>

                <div>
                  <div className="text-xl sm:text-2xl font-sign font-extrabold text-slate-900 dark:text-white tracking-tight">
                    ₱{card.price.toFixed(2)}
                    <span className="text-xs font-semibold text-muted ">/L</span>
                  </div>
                  <div
                    className={`text-xs font-bold mt-0.5 ${
                      isDown
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : isUp
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-muted '
                    }`}
                  >
                    {card.changeText}
                  </div>
                </div>

                <div className="text-xs text-muted font-medium pt-1 border-t border-slate-200/40 dark:border-slate-800/60 truncate">
                  {card.rangeText}
                </div>
              </a>
            );
          })}
        </div>

        {/* Next Week Forecast Strip */}
        <div className="p-3.5 sm:p-4 rounded-xl glass-panel-subtle border border-blue-400/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start space-x-2.5">
            <div className="p-2 rounded-xl bg-blue-500/15 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5">
              <Clock className="w-4 h-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-400/30">
                  {feed.nextWeek.badge}
                </span>
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  {feed.nextWeek.headline}
                </span>
              </div>
              <p className="text-xs text-muted dark:text-slate-300 mt-1">
                {feed.nextWeek.details}
              </p>
            </div>
          </div>

          <a
            href="https://www.fuelprice.ph/fuel-price-next-week"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary shrink-0 self-start sm:self-center"
          >
            <span>Next Week Forecast</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* 3. LIVE BRAND COMPARISON MATRIX (PETRON, SHELL, CALTEX, ETC.) */}
      {/* ------------------------------------------------------------- */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 glass-panel-subtle border-b border-white/20 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center space-x-2">
            <span className="font-bold text-slate-900 dark:text-white text-sm">
              Average Pump Prices by Brand (₱/Liter)
            </span>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-500/30">
              Green = Lowest Rate
            </span>
            <a
              href="https://www.fuelprice.ph/trip-fuel-cost-calculator"
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-600 dark:text-blue-400 font-bold hover:underline flex items-center space-x-1"
            >
              <span>fuelprice.ph Full Grid</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200/50 dark:border-slate-800/70 text-xs text-muted bg-white/30 dark:bg-slate-900/40">
                <th className="py-3 px-4 font-bold">Brand</th>
                <th className="py-3 px-3 font-bold text-right">RON 91</th>
                <th className="py-3 px-3 font-bold text-right">RON 95</th>
                <th className="py-3 px-3 font-bold text-right">RON 97</th>
                <th className="py-3 px-3 font-bold text-right">RON 100</th>
                <th className="py-3 px-3 font-bold text-right">Diesel</th>
                <th className="py-3 px-3 font-bold text-right">Diesel Plus</th>
                <th className="py-3 px-4 font-bold text-right">Kerosene</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/40 dark:divide-slate-800/50">
              {feed.brands.map((row) => {
                const renderCell = (val: number | null, lowest: number | null) => {
                  if (val === null) {
                    return <span className="text-xs italic text-muted ">—</span>;
                  }
                  const isLowest = lowest !== null && Math.abs(val - lowest) < 0.005;
                  return (
                    <span
                      className={
                        isLowest
                          ? 'inline-flex items-center px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-500/30'
                          : 'font-semibold text-slate-700 dark:text-slate-200'
                      }
                    >
                      ₱{val.toFixed(2)}
                    </span>
                  );
                };

                return (
                  <tr
                    key={row.brand}
                    className="hover:bg-white/40 dark:hover:bg-white/5 transition-colors"
                  >
                    <td className="py-3 px-4 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {row.brand}
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">{renderCell(row.ron91, lowestRates.ron91)}</td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">{renderCell(row.ron95, lowestRates.ron95)}</td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">{renderCell(row.ron97, null)}</td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">{renderCell(row.ron100, null)}</td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">{renderCell(row.diesel, lowestRates.diesel)}</td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">{renderCell(row.dieselPlus, null)}</td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">{renderCell(row.kerosene, lowestRates.kerosene)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Footer & Direct Category Links */}
        <div className="p-3.5 sm:px-5 glass-panel-subtle border-t border-white/20 dark:border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-muted ">
          <div className="flex items-center space-x-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Live weekly pump averages synced from www.fuelprice.ph.</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
            <a href="https://www.fuelprice.ph/gasoline-price-philippines" target="_blank" rel="noopener noreferrer" className="text-blue-600 dark:text-blue-400 hover:underline">Gasoline</a>
            <span>•</span>
            <a href="https://www.fuelprice.ph/diesel-price-philippines" target="_blank" rel="noopener noreferrer" className="text-blue-600 dark:text-blue-400 hover:underline">Diesel</a>
            <span>•</span>
            <a href="https://www.fuelprice.ph/kerosene-price-philippines" target="_blank" rel="noopener noreferrer" className="text-blue-600 dark:text-blue-400 hover:underline">Kerosene</a>
            <span>•</span>
            <a href="https://www.fuelprice.ph/lpg-price-philippines" target="_blank" rel="noopener noreferrer" className="text-blue-600 dark:text-blue-400 hover:underline">LPG</a>
          </div>
        </div>
      </div>
    </div>
  );
};
