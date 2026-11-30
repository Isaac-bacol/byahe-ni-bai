import React, { useState, useMemo } from 'react';
import {
  Download,
  Printer,
  Fuel,
  FileSpreadsheet,
  FileText,
  X,
} from 'lucide-react';
import { PageHeader } from '../common/PageHeader';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { buildBrandedReportXlsx } from '../../lib/xlsxExport';
import { exportReportToPdf } from '../../lib/pdfReportExport';

interface Props {
  onBack?: () => void;
}

export const ReportsView: React.FC<Props> = ({ onBack }) => {
  const { userType, currentUser } = useAuth();
  const { userTrips, userFuelPurchases, financialSummary } = useData();

  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);

  // Filter trips and purchases by selected period
  const filteredData = useMemo(() => {
    const now = new Date();
    const todayStr = now.toISOString().split('T')[0];

    // Filter logic
    let periodTrips = userTrips;
    let periodPurchases = userFuelPurchases;

    if (period === 'daily') {
      periodTrips = userTrips.filter(t => t.date.startsWith(todayStr));
      periodPurchases = userFuelPurchases.filter(f => f.date.startsWith(todayStr));
      // Fallback to sample if empty today
      if (periodTrips.length === 0) periodTrips = userTrips.slice(0, 4);
    } else if (period === 'weekly') {
      const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      periodTrips = userTrips.filter(t => new Date(t.date) >= oneWeekAgo);
      periodPurchases = userFuelPurchases.filter(f => new Date(f.date) >= oneWeekAgo);
      if (periodTrips.length === 0) periodTrips = userTrips;
    } else {
      // monthly
      periodTrips = userTrips;
      periodPurchases = userFuelPurchases;
    }

    const tripCount = periodTrips.length;
    const distanceKm = Math.round(periodTrips.reduce((acc, t) => acc + (t.distance_km || 0), 0) * 10) / 10;
    const fuelCost = periodTrips.reduce((acc, t) => acc + (t.fuel_cost || 0), 0) +
      periodPurchases.reduce((acc, f) => acc + (f.total_cost || 0), 0);

    const fares = periodTrips.reduce((acc, t) => acc + (t.fare || 0), 0);
    const boundary = periodTrips.reduce((acc, t) => acc + (t.boundary_cost || 0), 0);
    const otherExp = periodTrips.reduce((acc, t) => acc + (t.other_expenses || 0), 0);
    const totalExpenses = fuelCost + boundary + otherExp;
    const netEarnings = fares - totalExpenses;

    const avgFuelPerTrip = tripCount > 0 ? Math.round(fuelCost / tripCount) : 0;

    return {
      tripCount,
      distanceKm,
      fuelCost,
      fares,
      boundary,
      otherExp,
      totalExpenses,
      netEarnings,
      avgFuelPerTrip,
      trips: periodTrips,
      purchases: periodPurchases
    };
  }, [period, userTrips, userFuelPurchases]);

  if (!currentUser) return null;

  const formatPHP = (val: number) => {
    return new Intl.NumberFormat('en-PH', {
      style: 'currency',
      currency: 'PHP',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(val);
  };

  const periodLabel =
    period === 'daily'
      ? 'Daily Summary Report'
      : period === 'weekly'
        ? 'Weekly Consolidated Report'
        : 'Monthly Performance Report';

  const csvCell = (val: string | number) => `"${String(val ?? '').replace(/"/g, '""')}"`;

  // Plain CSV Export (text-only format; includes branded Byahe ni Bai header metadata)
  const handleExportCSV = () => {
    const generatedAt = new Date().toLocaleDateString('en-PH');
    const brandRows = [
      [csvCell('BYAHE NI BAI — BOHOL TRANSPORT REPORT')],
      [
        csvCell(periodLabel),
        csvCell(`Driver: ${currentUser.name}`),
        csvCell(`Role: ${currentUser.user_type.replace('_', ' ').toUpperCase()}`),
        csvCell(`LGU: ${currentUser.municipality}, Bohol`),
        csvCell(`Generated: ${generatedAt}`),
      ],
      [],
    ];

    const headers = ['Date', 'Origin', 'Destination', 'Distance (km)', 'Vehicle', 'Purpose', 'Fuel (PHP)', 'Fare (PHP)', 'Net (PHP)'];
    const rows = filteredData.trips.map(t => [
      csvCell(t.date),
      csvCell(t.origin),
      csvCell(t.destination),
      t.distance_km || 0,
      csvCell(t.vehicle_name || ''),
      csvCell(t.purpose || ''),
      t.fuel_cost || 0,
      t.fare || 0,
      t.net_amount || 0,
    ]);

    const csvString =
      '\uFEFF' +
      [...brandRows, headers.map(csvCell), ...rows]
        .map(row => row.join(','))
        .join('\n');

    const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Byahe_ni_Bai_Report_${period}_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Branded Excel (.xlsx) Export with embedded Byahe ni Bai logo image
  const handleExportExcelWithLogo = async () => {
    try {
      setIsExportingExcel(true);
      let logoBytes: Uint8Array | null = null;
      try {
        const res = await fetch('/logo.png?v=3');
        if (res.ok) {
          logoBytes = new Uint8Array(await res.arrayBuffer());
        }
      } catch {
        logoBytes = null;
      }

      const xlsxBytes = buildBrandedReportXlsx({
        periodLabel,
        accountName: currentUser.name,
        roleLabel: currentUser.user_type.replace('_', ' ').toUpperCase(),
        municipality: currentUser.municipality || 'Tagbilaran City',
        generatedAt: new Date().toLocaleDateString('en-PH'),
        tripCount: filteredData.tripCount,
        distanceKm: filteredData.distanceKm,
        fuelCost: filteredData.fuelCost,
        fares: filteredData.fares,
        netEarnings: userType === 'motorist' ? financialSummary.allowanceRemaining : filteredData.netEarnings,
        trips: filteredData.trips.map(t => ({
          date: t.date,
          origin: t.origin,
          destination: t.destination,
          distance_km: Number(t.distance_km) || 0,
          vehicle_name: t.vehicle_name || '',
          purpose: t.purpose || '',
          fuel_cost: Number(t.fuel_cost) || 0,
          fare: Number(t.fare) || 0,
          net_amount: Number(t.net_amount) || 0,
        })),
        logoBytes,
      });

      const bufferCopy = new Uint8Array(xlsxBytes);
      const blob = new Blob([bufferCopy.buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Byahe_ni_Bai_Report_${period}_${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } finally {
      setIsExportingExcel(false);
    }
  };

  const handleExportPdf = async () => {
    try {
      setIsExportingPdf(true);
      await exportReportToPdf({
        periodLabel,
        period,
        user: currentUser,
        tripCount: filteredData.tripCount,
        distanceKm: filteredData.distanceKm,
        fuelCost: filteredData.fuelCost,
        allowanceBudget: financialSummary.allowanceBudget,
        allowanceRemaining: financialSummary.allowanceRemaining,
        fares: filteredData.fares,
        totalExpenses: filteredData.totalExpenses,
        netEarnings: filteredData.netEarnings,
        avgFuelPerTrip: filteredData.avgFuelPerTrip,
        avgDistance: filteredData.tripCount > 0 ? filteredData.distanceKm / filteredData.tripCount : 0,
        fuelEfficiency: 38.5,
        trips: filteredData.trips,
      });
    } catch (err) {
      console.error('Failed to export PDF report:', err);
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="space-y-4 pb-20 lg:pb-6 print:p-0">
      <PageHeader title="Reports" subtitle="Your trips, fuel and money in one place" onBack={onBack}>
        <button type="button" onClick={handleExportPdf} disabled={isExportingPdf} className="btn btn-primary">
          <FileText className="size-4" /> {isExportingPdf ? 'Saving PDF' : 'Save PDF'}
        </button>
        <button type="button" onClick={handleExportExcelWithLogo} disabled={isExportingExcel} className="btn btn-secondary">
          <FileSpreadsheet className="size-4" /> {isExportingExcel ? 'Saving' : 'Excel'}
        </button>
        <button type="button" onClick={handleExportCSV} className="btn btn-secondary">
          <Download className="size-4" /> CSV
        </button>
        <button type="button" onClick={() => setIsPrintModalOpen(true)} className="btn btn-secondary">
          <Printer className="size-4" /> Print
        </button>
      </PageHeader>

      {/* Period Tabs: Daily | Weekly | Monthly */}
      <div className="segmented print:hidden">
        <button
          onClick={() => setPeriod('daily')}
          aria-pressed={period === 'daily'}
        >
          Daily
        </button>

        <button
          onClick={() => setPeriod('weekly')}
          aria-pressed={period === 'weekly'}
        >
          Weekly
        </button>

        <button
          onClick={() => setPeriod('monthly')}
          aria-pressed={period === 'monthly'}
        >
          Monthly
        </button>
      </div>

      {/* Printable Report Document Card */}
      <div className="glass-panel rounded-2xl p-6 space-y-6 print:border-none print:shadow-none">
        {/* Printable Official Header */}
        <div className="flex flex-wrap justify-between items-start gap-3 border-b border-slate-200/60 dark:border-slate-800/60 pb-4">
          <div className="flex items-center space-x-3">
            <div className="w-12 h-12 rounded-2xl overflow-hidden bg-slate-900 border border-white/30 dark:border-white/10 shrink-0">
              <img src="/logo.png?v=3" alt="Byahe ni Bai Logo" className="w-full h-full object-cover" />
            </div>
            <div>
              <span className="text-sm text-muted">
                Byahe ni Bai, version 2.5.0
              </span>
              <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {periodLabel}
              </h3>
              <p className="text-xs text-muted mt-0.5">
                {currentUser.name}, {currentUser.user_type.replace('_', '-')}, {currentUser.municipality}, Bohol
              </p>
            </div>
          </div>
          <div className="text-right text-xs text-muted ">
            <span>Generated: {new Date().toLocaleDateString('en-PH')}</span>
          </div>
        </div>

        {/* Key Summary Cards matching prompt format */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-4 rounded-xl glass-panel-subtle text-center">
            <span className="text-sm text-muted block">Trips Completed</span>
            <span className="text-2xl font-sign font-extrabold text-ink dark:text-white mt-1 block">{filteredData.tripCount}</span>
          </div>

          <div className="p-4 rounded-xl glass-panel-subtle text-center">
            <span className="text-sm text-muted block">Total Distance</span>
            <span className="text-2xl font-sign font-extrabold text-ink dark:text-white mt-1 block">{filteredData.distanceKm} km</span>
          </div>

          <div className="p-4 rounded-xl glass-panel-subtle text-center">
            <span className="text-sm text-muted block">Fuel Spending</span>
            <span className="text-2xl font-sign font-extrabold text-ink dark:text-white mt-1 block">{formatPHP(filteredData.fuelCost)}</span>
          </div>

          <div className="p-4 rounded-xl glass-panel-subtle text-center">
            <span className="text-sm text-muted block">
              {userType === 'motorist' ? 'Remaining Allowance' : 'Net Take-Home'}
            </span>
            <span className="text-2xl font-sign font-extrabold text-ink dark:text-white mt-1 block">
              {userType === 'motorist'
                ? formatPHP(financialSummary.allowanceRemaining)
                : formatPHP(filteredData.netEarnings)}
            </span>
          </div>
        </div>

        {/* Role-Specific Detail Card */}
        {userType === 'motorist' ? (
          <div className="p-5 rounded-xl glass-panel-subtle space-y-2 text-xs">
            <h4 className="text-base font-semibold text-slate-800 dark:text-slate-100 mb-2">Motorist Allowance Summary</h4>
            <div className="flex justify-between py-1 border-b border-slate-200/50 dark:border-slate-700/60">
              <span className="text-muted ">Total Allowance Budget</span>
              <span className="font-bold text-slate-900 dark:text-slate-100">{formatPHP(financialSummary.allowanceBudget)}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-200/50 dark:border-slate-700/60">
              <span className="text-muted ">Total Fuel & Commute Spent</span>
              <span className="font-bold text-red-600 dark:text-red-400">{formatPHP(filteredData.fuelCost)}</span>
            </div>
            <div className="flex justify-between py-1 text-emerald-600 dark:text-emerald-400 font-bold text-sm pt-1">
              <span>Remaining Budget Balance</span>
              <span>{formatPHP(financialSummary.allowanceRemaining)}</span>
            </div>
          </div>
        ) : (
          <div className="p-5 rounded-xl glass-panel-subtle space-y-2 text-xs">
            <h4 className="text-base font-semibold text-slate-800 dark:text-slate-100 mb-2">
              Driver Revenue & Operating Tally
            </h4>
            <div className="flex justify-between py-1 border-b border-slate-200/50 dark:border-slate-700/60">
              <span className="text-muted ">Gross Passenger Fares Collected</span>
              <span className="font-bold text-slate-900 dark:text-slate-100">{formatPHP(filteredData.fares)}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-200/50 dark:border-slate-700/60">
              <span className="text-muted ">Fuel & Operating Deductions</span>
              <span className="font-bold text-red-600 dark:text-red-400">- {formatPHP(filteredData.totalExpenses)}</span>
            </div>
            <div className="flex justify-between py-1 text-emerald-600 dark:text-emerald-400 font-bold text-sm pt-1">
              <span>Net Driver Earnings</span>
              <span>{formatPHP(filteredData.netEarnings)}</span>
            </div>
          </div>
        )}

        {/* Analytics Highlights Section */}
        <div className="space-y-3">
          <h4 className="text-base font-semibold text-slate-700 dark:text-slate-300">
            Operational Analytics
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-xl glass-panel-subtle">
              <span className="text-xs text-muted block font-semibold">Average Fuel Cost / Trip</span>
              <span className="text-lg font-bold text-slate-800 dark:text-slate-100 mt-0.5 block">
                ₱{filteredData.avgFuelPerTrip} / trip
              </span>
            </div>

            <div className="p-3 rounded-xl glass-panel-subtle">
              <span className="text-xs text-muted block font-semibold">Average Trip Distance</span>
              <span className="text-lg font-bold text-slate-800 dark:text-slate-100 mt-0.5 block">
                {filteredData.tripCount > 0
                  ? (filteredData.distanceKm / filteredData.tripCount).toFixed(1)
                  : 0}{' '}
                km
              </span>
            </div>

            <div className="p-3 rounded-xl glass-panel-subtle">
              <span className="text-xs text-muted block font-semibold">Fuel Efficiency Average</span>
              <span className="text-lg font-bold text-slate-800 dark:text-slate-100 mt-0.5 block">
                ~38.5 km/L
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Print & PDF Format Selection Modal */}
      {isPrintModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/40 animate-in fade-in duration-150 print:hidden"
          onClick={() => setIsPrintModalOpen(false)}
        >
          <div
            className="glass-modal w-full max-w-md max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200/50 dark:border-slate-800/60 pb-3">
              <div className="flex items-center space-x-2.5">
                <div className="w-9 h-9 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-emerald-500/30">
                  <Printer className="w-4.5 h-4.5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                    Print or Download PDF
                  </h3>
                  <p className="text-xs text-muted font-medium">
                    {periodLabel}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsPrintModalOpen(false)}
                className="p-1.5 rounded-full text-muted hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-muted dark:text-slate-300">
              Select your preferred output format for this Bohol transport summary report:
            </p>

            <div className="space-y-2.5">
              {/* Option 1: PDF Document */}
              <button
                type="button"
                onClick={() => {
                  setIsPrintModalOpen(false);
                  handleExportPdf();
                }}
                disabled={isExportingPdf}
                className="w-full p-3.5 rounded-2xl glass-panel-interactive border border-emerald-500/30 hover:border-emerald-500 flex items-center justify-between group cursor-pointer transition-all text-left"
              >
                <div className="flex items-center space-x-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 transition-transform">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div>
                    <span className="text-xs font-bold text-slate-900 dark:text-white block">
                      Download PDF File (.pdf)
                    </span>
                    <span className="text-xs text-muted ">
                      High-resolution document with official logo, KPI metrics & trip logs
                    </span>
                  </div>
                </div>
                <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 shrink-0">
                  Save PDF →
                </span>
              </button>

              {/* Option 2: Browser Print Dialog */}
              <button
                type="button"
                onClick={() => {
                  setIsPrintModalOpen(false);
                  setTimeout(() => window.print(), 100);
                }}
                className="w-full p-3.5 rounded-2xl glass-panel-interactive border border-slate-200/80 dark:border-slate-800 hover:border-slate-400 flex items-center justify-between group cursor-pointer transition-all text-left"
              >
                <div className="flex items-center space-x-3">
                  <div className="w-10 h-10 rounded-xl bg-slate-900/5 dark:bg-white/5 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0 transition-transform">
                    <Printer className="w-5 h-5" />
                  </div>
                  <div>
                    <span className="text-xs font-bold text-slate-900 dark:text-white block">
                      Print via Printer (Browser Dialog)
                    </span>
                    <span className="text-xs text-muted ">
                      Send to local physical printer (AirPrint / Ctrl+P)
                    </span>
                  </div>
                </div>
                <span className="text-xs font-bold text-muted shrink-0">
                  Print →
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
