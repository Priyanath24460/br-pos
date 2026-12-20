import { useState, useEffect, useCallback } from 'react';
import {
  Calendar,
  TrendingUp,
  DollarSign,
  ShoppingBag,
  Wrench,
  CreditCard,
  Award,
  RefreshCw,
} from 'lucide-react';
import { formatMoney, getLocalMonthISO, getLocalTodayISO } from '../lib/format';
import type { ToastType } from '../components/Toast';
import type { PeriodMetrics, ProfitReport } from '../types/pos';

interface ReportsPageProps {
  currency: string;
  notify: (message: string, type?: ToastType) => void;
}

const EMPTY_METRICS: PeriodMetrics = {
  invoice_count: 0,
  items_sold: 0,
  gross_sales: 0,
  total_discount: 0,
  net_revenue: 0,
  total_cogs: 0,
  net_product_profit: 0,
  delivered_repair_jobs: 0,
  delivered_repair_revenue: 0,
  total_combined_earnings: 0,
  payment_breakdown: [],
};

export default function ReportsPage({ currency, notify }: ReportsPageProps) {
  const [selectedDate, setSelectedDate] = useState<string>(() => getLocalTodayISO());
  const [selectedMonth, setSelectedMonth] = useState<string>(() => getLocalMonthISO());
  const [report, setReport] = useState<ProfitReport | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  const loadReport = useCallback(
    async (dateVal: string, monthVal: string) => {
      setLoading(true);
      try {
        const data = await window.api.getProfitReport({
          date: dateVal,
          month: monthVal,
        });
        setReport(data);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Failed to load profit report', 'error');
      } finally {
        setLoading(false);
      }
    },
    [notify]
  );

  useEffect(() => {
    void loadReport(selectedDate, selectedMonth);
  }, [selectedDate, selectedMonth, loadReport]);

  const daily: PeriodMetrics = report?.daily ?? EMPTY_METRICS;
  const monthly: PeriodMetrics = report?.monthly ?? EMPTY_METRICS;

  const calcMargin = (profit: number, revenue: number): string => {
    if (!revenue || revenue <= 0) return '0.0%';
    return `${((profit / revenue) * 100).toFixed(1)}%`;
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-y-auto p-5 space-y-5">
      {/* Header & Date/Month Pickers */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-zinc-100">
            Summary • Daily &amp; Monthly Profit Report
          </h2>
          <p className="text-xs text-zinc-400">
            Real-time offline profit analysis from sales revenue, cost of goods sold (COGS),
            discounts, and delivered repairs
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 bg-zinc-800/80 border border-zinc-700/80 rounded-lg px-3 py-1.5 text-xs">
            <Calendar className="w-3.5 h-3.5 text-blue-400" />
            <span className="text-zinc-400">Day:</span>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedDate(val);
                if (val && val.length >= 7) {
                  setSelectedMonth(val.slice(0, 7));
                }
              }}
              className="bg-transparent text-zinc-100 font-mono focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2 bg-zinc-800/80 border border-zinc-700/80 rounded-lg px-3 py-1.5 text-xs">
            <Calendar className="w-3.5 h-3.5 text-zinc-400" />
            <span className="text-zinc-400">Month:</span>
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="bg-transparent text-zinc-100 font-mono focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => void loadReport(selectedDate, selectedMonth)}
            className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-300 hover:text-zinc-100 transition-colors"
            title="Refresh Report"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-blue-400' : ''}`} />
          </button>
        </div>
      </div>

      {/* DAILY REPORT SECTION */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300 flex items-center gap-1.5">
            <DollarSign className="w-4 h-4 text-blue-400" />
            Daily Performance ({selectedDate})
          </h3>
          <span className="text-xs text-zinc-400">
            {daily.invoice_count} invoice(s) • {daily.items_sold} unit(s) sold
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-4 rounded-xl bg-zinc-800/75 border border-zinc-700/70">
            <div className="text-xs text-zinc-400">Daily Net Sales Revenue</div>
            <div className="text-xl font-bold font-mono text-zinc-100 mt-1">
              {formatMoney(daily.net_revenue, currency)}
            </div>
            <div className="text-[11px] text-zinc-500 mt-1">
              Gross: {formatMoney(daily.gross_sales, currency)} • Disc: -
              {formatMoney(daily.total_discount, currency)}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-zinc-800/75 border border-zinc-700/70">
            <div className="text-xs text-zinc-400">Daily Product Cost (COGS)</div>
            <div className="text-xl font-bold font-mono text-zinc-200 mt-1">
              {formatMoney(daily.total_cogs, currency)}
            </div>
            <div className="text-[11px] text-zinc-500 mt-1">
              Based on historical buying price at time of sale
            </div>
          </div>

          <div className="p-4 rounded-xl bg-zinc-800/90 border border-emerald-800/50">
            <div className="text-xs text-zinc-300 font-medium flex items-center justify-between">
              <span>Daily Net Product Profit</span>
              <span className="px-1.5 py-0.5 rounded bg-emerald-950/60 text-emerald-300/90 border border-emerald-800/50 text-[10px] font-mono">
                {calcMargin(daily.net_product_profit, daily.net_revenue)} margin
              </span>
            </div>
            <div className="text-xl font-bold font-mono text-emerald-400/90 mt-1">
              {formatMoney(daily.net_product_profit, currency)}
            </div>
            <div className="text-[11px] text-zinc-400 mt-1">
              Net Revenue minus COGS &amp; Discounts
            </div>
          </div>

          <div className="p-4 rounded-xl bg-zinc-800/75 border border-zinc-700/70">
            <div className="text-xs text-zinc-400 flex items-center gap-1.5">
              <Wrench className="w-3.5 h-3.5 text-zinc-400" />
              Delivered Repairs ({daily.delivered_repair_jobs})
            </div>
            <div className="text-xl font-bold font-mono text-zinc-100 mt-1">
              {formatMoney(daily.delivered_repair_revenue, currency)}
            </div>
            <div className="text-[11px] text-zinc-400 mt-1">
              Combined Day Earnings:{' '}
              <span className="font-mono font-semibold text-zinc-200">
                {formatMoney(daily.total_combined_earnings, currency)}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* MONTHLY REPORT SECTION */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300 flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4 text-emerald-400/90" />
            Monthly Summary ({selectedMonth})
          </h3>
          <span className="text-xs text-zinc-400">
            {monthly.invoice_count} invoice(s) • {monthly.items_sold} unit(s) sold
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-4 rounded-xl bg-zinc-800/75 border border-zinc-700/70">
            <div className="text-xs text-zinc-400">Monthly Net Sales Revenue</div>
            <div className="text-xl font-bold font-mono text-zinc-100 mt-1">
              {formatMoney(monthly.net_revenue, currency)}
            </div>
            <div className="text-[11px] text-zinc-500 mt-1">
              Discounts Given: {formatMoney(monthly.total_discount, currency)}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-zinc-800/75 border border-zinc-700/70">
            <div className="text-xs text-zinc-400">Monthly Product Cost (COGS)</div>
            <div className="text-xl font-bold font-mono text-zinc-200 mt-1">
              {formatMoney(monthly.total_cogs, currency)}
            </div>
            <div className="text-[11px] text-zinc-500 mt-1">
              {monthly.items_sold} total hardware items sold
            </div>
          </div>

          <div className="p-4 rounded-xl bg-zinc-800/90 border border-emerald-800/50">
            <div className="text-xs text-zinc-300 font-medium flex items-center justify-between">
              <span>Monthly Net Product Profit</span>
              <span className="px-1.5 py-0.5 rounded bg-emerald-950/60 text-emerald-300/90 border border-emerald-800/50 text-[10px] font-mono">
                {calcMargin(monthly.net_product_profit, monthly.net_revenue)}
              </span>
            </div>
            <div className="text-xl font-bold font-mono text-emerald-400/90 mt-1">
              {formatMoney(monthly.net_product_profit, currency)}
            </div>
            <div className="text-[11px] text-zinc-400 mt-1">Pure retail profit after discounts</div>
          </div>

          <div className="p-4 rounded-xl bg-zinc-800/75 border border-zinc-700/70">
            <div className="text-xs text-zinc-400">Monthly Repairs + Retail Total</div>
            <div className="text-xl font-bold font-mono text-zinc-100 mt-1">
              {formatMoney(monthly.total_combined_earnings, currency)}
            </div>
            <div className="text-[11px] text-zinc-400 mt-1">
              Includes {formatMoney(monthly.delivered_repair_revenue, currency)} from{' '}
              {monthly.delivered_repair_jobs} delivered repair(s)
            </div>
          </div>
        </div>
      </section>

      {/* BOTTOM TABLES: Daily Breakdown + Top Profitable Products & Payment Methods */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* Day-by-Day Table for Selected Month */}
        <div className="xl:col-span-2 rounded-xl border border-zinc-700/70 bg-zinc-800/60 overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-zinc-700/70 bg-zinc-800 flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-200 flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 text-zinc-400" />
              Day-by-Day Profit Breakdown ({selectedMonth})
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-800 text-[11px] uppercase text-zinc-400">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-3 text-center">Invoices</th>
                  <th className="py-2.5 px-3 text-center">Items</th>
                  <th className="py-2.5 px-3 text-right">Net Revenue</th>
                  <th className="py-2.5 px-3 text-right">COGS</th>
                  <th className="py-2.5 px-4 text-right">Net Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800">
                {!report?.dailyBreakdown?.length ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-zinc-500">
                      No sales recorded in {selectedMonth}.
                    </td>
                  </tr>
                ) : (
                  report.dailyBreakdown.map((row) => (
                    <tr
                      key={row.day}
                      onClick={() => setSelectedDate(row.day)}
                      className={`cursor-pointer transition-colors ${
                        row.day === selectedDate ? 'bg-blue-500/10' : 'hover:bg-zinc-800/80'
                      }`}
                    >
                      <td className="py-2.5 px-4 font-mono font-medium text-zinc-200">
                        {row.day}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-zinc-300">
                        {row.invoice_count}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-zinc-300">
                        {row.items_sold}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-zinc-100">
                        {formatMoney(row.net_revenue, currency)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-zinc-400">
                        {formatMoney(row.total_cogs, currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold text-emerald-400/90">
                        {formatMoney(row.net_profit, currency)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right Column: Payment Methods & Top Products */}
        <div className="space-y-4">
          {/* Payment Methods Breakdown */}
          <div className="rounded-xl border border-zinc-700/70 bg-zinc-800/60 overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-700/70 bg-zinc-800 flex items-center gap-2 text-xs font-semibold text-zinc-200">
              <CreditCard className="w-4 h-4 text-zinc-400" />
              Monthly Payment Channels ({selectedMonth})
            </div>
            <div className="p-3.5 space-y-2 text-xs">
              {!monthly.payment_breakdown?.length ? (
                <p className="text-zinc-500 text-center py-4">No payments recorded yet.</p>
              ) : (
                monthly.payment_breakdown.map((pm) => (
                  <div
                    key={pm.payment_method}
                    className="flex items-center justify-between p-2.5 rounded-lg bg-zinc-900/70 border border-zinc-700/60"
                  >
                    <div>
                      <span className="font-medium text-zinc-200">{pm.payment_method}</span>
                      <span className="text-[11px] text-zinc-500 ml-2">
                        ({pm.count} bill{pm.count > 1 ? 's' : ''})
                      </span>
                    </div>
                    <span className="font-mono font-semibold text-zinc-100">
                      {formatMoney(pm.amount, currency)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Top Profitable Products */}
          <div className="rounded-xl border border-zinc-700/70 bg-zinc-800/60 overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-700/70 bg-zinc-800 flex items-center gap-2 text-xs font-semibold text-zinc-200">
              <Award className="w-4 h-4 text-zinc-400" />
              Top Profitable Products ({selectedMonth})
            </div>
            <div className="p-3.5 space-y-2 text-xs">
              {!report?.topProducts?.length ? (
                <p className="text-zinc-500 text-center py-4">No product sales this month.</p>
              ) : (
                report.topProducts.map((tp, idx) => (
                  <div
                    key={tp.id || idx}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-zinc-900/70 border border-zinc-700/60"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-zinc-200 truncate">
                        {tp.name || 'Product'}
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        Sold: {tp.qty_sold} • Rev: {formatMoney(tp.gross_revenue, currency)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono font-semibold text-emerald-400/90">
                        +{formatMoney(tp.gross_profit, currency)}
                      </div>
                      <div className="text-[10px] text-zinc-500">gross profit</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
