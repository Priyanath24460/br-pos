import { useState, useEffect, useCallback, type FormEvent } from 'react';
import {
  Search,
  ShieldCheck,
  ShieldAlert,
  ShieldOff,
  FileText,
  Printer,
  ChevronDown,
  ChevronUp,
  User,
  Phone,
  RotateCcw,
} from 'lucide-react';
import { formatDateTime, formatMoney } from '../lib/format';
import type { ToastType } from '../components/Toast';
import type { Sale, WarrantyInfo, WarrantyLookupItem } from '../types/pos';

interface SalesWarrantyPageProps {
  currency: string;
  notify: (message: string, type?: ToastType) => void;
  onPrintInvoice?: (sale: Sale) => void;
}

export default function SalesWarrantyPage({
  currency,
  notify,
  onPrintInvoice,
}: SalesWarrantyPageProps) {
  const [query, setQuery] = useState<string>('');
  const [sales, setSales] = useState<Sale[]>([]);
  const [warrantyItems, setWarrantyItems] = useState<WarrantyLookupItem[]>([]);
  const [expandedSaleId, setExpandedSaleId] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  const performSearch = useCallback(
    async (searchText: string) => {
      setLoading(true);
      try {
        const res = await window.api.searchSalesAndWarranty({
          query: searchText,
          limit: 150,
        });
        setSales(res?.sales || []);
        setWarrantyItems(res?.warrantyItems || []);
        if (searchText.trim() && res?.sales?.length === 1 && res.sales[0]) {
          setExpandedSaleId(res.sales[0].id);
        }
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Failed to search sales and warranty records',
          'error'
        );
      } finally {
        setLoading(false);
      }
    },
    [notify]
  );

  useEffect(() => {
    void performSearch('');
  }, [performSearch]);

  const handleSubmitSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void performSearch(query);
  };

  const renderWarrantyBadge = (warranty: WarrantyInfo | undefined, months: number) => {
    if (!warranty || !warranty.has_warranty || months <= 0) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-medium bg-zinc-800 text-zinc-400 border border-zinc-700">
          <ShieldOff className="w-3 h-3" />
          No Warranty
        </span>
      );
    }

    if (warranty.status === 'Active') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-medium bg-emerald-950/55 text-emerald-300/90 border border-emerald-800/50">
          <ShieldCheck className="w-3.5 h-3.5" />
          Active • {warranty.days_remaining}d left (Exp: {warranty.expiry_date})
        </span>
      );
    }

    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-medium bg-rose-950/60 text-rose-300/90 border border-rose-800/50">
        <ShieldAlert className="w-3.5 h-3.5" />
        Expired on {warranty.expiry_date}
      </span>
    );
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden p-5 space-y-4">
      {/* Header */}
      <div>
        <h2 className="text-lg font-semibold text-zinc-100">
          Sales History &amp; Warranty Verification
        </h2>
        <p className="text-xs text-zinc-400">
          Scan or type an Invoice Number or Hardware Serial Number (S/N) to verify warranty coverage
          and reprint receipts
        </p>
      </div>

      {/* Search Bar */}
      <form onSubmit={handleSubmitSearch} className="flex gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!e.target.value.trim()) {
                void performSearch('');
              }
            }}
            placeholder="Search by Invoice No (INV-...), Serial Number (S/N), Customer Name, or Phone..."
            className="w-full pl-10 pr-4 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 text-xs font-mono text-zinc-100 placeholder-zinc-500 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs transition-colors"
        >
          {loading ? 'Searching...' : 'Check Warranty / Search'}
        </button>
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              void performSearch('');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-medium border border-zinc-700 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        )}
      </form>

      <div className="flex-1 overflow-y-auto space-y-5 pr-1">
        {/* Direct Serial Number / Invoice Warranty Matches Panel */}
        {query.trim() && warrantyItems.length > 0 && (
          <div className="rounded-xl border border-zinc-700 bg-zinc-800/60 overflow-hidden">
            <div className="px-4 py-2.5 bg-zinc-800 border-b border-zinc-700 flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-100 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-blue-400" />
                Warranty Lookup Matches ({warrantyItems.length} item
                {warrantyItems.length > 1 ? 's' : ''})
              </span>
              <span className="text-[11px] text-zinc-400">
                Matched by Serial Number or Invoice No
              </span>
            </div>

            <div className="divide-y divide-zinc-800">
              {warrantyItems.map((wi) => (
                <div
                  key={wi.id}
                  className="p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 bg-zinc-800/40"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-sm text-zinc-100">
                        {wi.product_name || `Product #${wi.product_id}`}
                      </span>
                      <span className="text-xs font-mono text-zinc-400">×{wi.qty}</span>
                      {wi.serial_number && (
                        <span className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-700 font-mono text-xs font-medium text-zinc-200">
                          S/N: {wi.serial_number}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-zinc-400 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span>
                        Invoice:{' '}
                        <span className="font-mono font-semibold text-zinc-200">
                          {wi.invoice_no}
                        </span>
                      </span>
                      <span>•</span>
                      <span>Customer: {wi.customer_name}</span>
                      {wi.customer_phone && <span>({wi.customer_phone})</span>}
                      <span>•</span>
                      <span>Sold: {formatDateTime(wi.sold_at)}</span>
                    </div>
                  </div>

                  <div className="flex flex-col items-start md:items-end gap-1 shrink-0">
                    {renderWarrantyBadge(wi.warranty, wi.warranty_months)}
                    <span className="text-[11px] text-zinc-400">
                      Term: {wi.warranty_months} Months • Unit Price:{' '}
                      <span className="font-mono text-zinc-200">
                        {formatMoney(wi.unit_price, currency)}
                      </span>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Invoices History List */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs text-zinc-400 px-1">
            <span className="font-medium uppercase tracking-wider">
              {query.trim()
                ? `Matching Sales Invoices (${sales.length})`
                : `Recent Invoices (${sales.length})`}
            </span>
            <span>Click an invoice to inspect items, serial numbers &amp; warranty status</span>
          </div>

          {sales.length === 0 ? (
            <div className="py-16 text-center rounded-xl border border-zinc-800 bg-zinc-800/40 text-zinc-500 space-y-2">
              <FileText className="w-10 h-10 mx-auto text-zinc-700" />
              <p className="text-sm font-medium text-zinc-400">No sales invoices found</p>
              <p className="text-xs">
                {query.trim()
                  ? `No invoice or serial number matched "${query}".`
                  : 'Completed sales from the POS Billing screen will appear here.'}
              </p>
            </div>
          ) : (
            sales.map((sale) => {
              const isExpanded = expandedSaleId === sale.id;
              return (
                <div
                  key={sale.id}
                  className="rounded-xl border border-zinc-700/70 bg-zinc-800/75 overflow-hidden"
                >
                  {/* Invoice Summary Row */}
                  <div
                    onClick={() => setExpandedSaleId(isExpanded ? null : sale.id)}
                    className="p-4 cursor-pointer hover:bg-zinc-800 transition-colors flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-mono font-semibold text-xs px-2.5 py-1 rounded bg-zinc-900 border border-zinc-700 text-zinc-200">
                        {sale.invoice_no}
                      </span>

                      <div>
                        <div className="flex items-center gap-2 text-xs font-medium text-zinc-100">
                          <span className="inline-flex items-center gap-1">
                            <User className="w-3.5 h-3.5 text-zinc-400" />
                            {sale.customer_name}
                          </span>
                          {sale.customer_phone && (
                            <span className="inline-flex items-center gap-1 text-zinc-400 font-mono font-normal">
                              <Phone className="w-3 h-3" />
                              {sale.customer_phone}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-400 mt-0.5">
                          {formatDateTime(sale.created_at)} • {sale.items?.length || 0} line item(s)
                          • <span className="text-zinc-300 font-medium">{sale.payment_method}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <div className="text-sm font-bold font-mono text-zinc-100">
                          {formatMoney(sale.total_amount, currency)}
                        </div>
                        {sale.discount > 0 && (
                          <div className="text-[10px] text-zinc-400 font-mono">
                            Disc: -{formatMoney(sale.discount, currency)}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onPrintInvoice?.(sale);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 text-xs font-medium transition-colors"
                      >
                        <Printer className="w-3.5 h-3.5 text-zinc-400" />
                        Receipt
                      </button>

                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4 text-zinc-400" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-zinc-400" />
                      )}
                    </div>
                  </div>

                  {/* Expanded Line Items & Serial / Warranty Details */}
                  {isExpanded && (
                    <div className="border-t border-zinc-700/70 bg-zinc-900/70 p-4">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-zinc-800 text-[11px] uppercase text-zinc-400">
                            <th className="pb-2 pr-3">Product</th>
                            <th className="pb-2 px-3">Serial Number</th>
                            <th className="pb-2 px-3">Warranty Status</th>
                            <th className="pb-2 px-2 text-center">Qty</th>
                            <th className="pb-2 px-2 text-right">Unit Price</th>
                            <th className="pb-2 pl-2 text-right">Line Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-800/80">
                          {(sale.items || []).map((item) => (
                            <tr key={item.id}>
                              <td className="py-2.5 pr-3">
                                <div className="font-medium text-zinc-100">
                                  {item.product_name || `Product #${item.product_id}`}
                                </div>
                                {item.barcode && (
                                  <div className="text-[10px] font-mono text-zinc-500">
                                    {item.barcode}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 font-mono">
                                {item.serial_number ? (
                                  <span className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-200 border border-zinc-700 text-[11px] font-medium">
                                    {item.serial_number}
                                  </span>
                                ) : (
                                  <span className="text-zinc-600">—</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3">
                                {renderWarrantyBadge(item.warranty, item.warranty_months)}
                              </td>
                              <td className="py-2.5 px-2 text-center font-mono text-zinc-200">
                                {item.qty}
                              </td>
                              <td className="py-2.5 px-2 text-right font-mono text-zinc-300">
                                {formatMoney(item.unit_price, currency)}
                              </td>
                              <td className="py-2.5 pl-2 text-right font-mono font-semibold text-zinc-100">
                                {formatMoney(item.qty * item.unit_price, currency)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
