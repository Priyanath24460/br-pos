import { useEffect, useCallback } from 'react';
import { Printer, X, ShieldCheck, Wrench, Cpu } from 'lucide-react';
import { formatDateTime, formatMoney } from '../lib/format';
import type { Repair, Sale } from '../types/pos';

export type ReceiptModalTarget =
  | { mode: 'sale'; data: Sale; autoPrint?: boolean }
  | { mode: 'repair'; data: Repair; autoPrint?: boolean };

type ReceiptModalProps = ReceiptModalTarget & {
  currency?: string;
  onClose: () => void;
};

export default function ReceiptModal({
  mode,
  data,
  currency = '$',
  autoPrint = false,
  onClose,
}: ReceiptModalProps) {
  const handlePrint = useCallback(async () => {
    try {
      if (window.api?.printReceipt) {
        await window.api.printReceipt();
      } else {
        window.print();
      }
    } catch {
      window.print();
    }
  }, []);

  useEffect(() => {
    if (!data || !autoPrint) return;
    const timer = setTimeout(() => {
      void handlePrint();
    }, 220);
    return () => clearTimeout(timer);
  }, [data, autoPrint, handlePrint]);

  return (
    <div className="print-only-container fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-lg bg-zinc-900 border border-zinc-700 rounded-2xl shadow-2xl overflow-hidden">
        {/* Modal Toolbar (Hidden when printing) */}
        <div className="no-print flex items-center justify-between px-5 py-3.5 bg-zinc-800/90 border-b border-zinc-700/80">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Printer className="w-4 h-4 text-blue-400" />
            {mode === 'repair' ? 'Repair Job Card Preview' : 'Sales Invoice Receipt'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handlePrint()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs transition-colors"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Now
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-700/70 transition-colors"
              title="Close (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Document Area */}
        <div className="p-5 bg-zinc-900 max-h-[80vh] overflow-y-auto">
          <div
            id="printable-area"
            className="bg-white text-slate-900 rounded-xl p-6 shadow-md font-sans text-xs leading-relaxed"
          >
            {/* Shop Header */}
            <div className="text-center border-b-2 border-dashed border-slate-300 pb-4 mb-4">
              <div className="inline-flex items-center justify-center gap-1.5 font-bold text-base tracking-tight text-slate-950 uppercase">
                <Cpu className="w-4 h-4" />
                BR COMPUTER SHOP &amp; SERVICE
              </div>
              <p className="text-[11px] text-slate-600 mt-0.5">
                Custom PCs • Components • Laptops • Chip-Level Repairs
              </p>
              <p className="text-[11px] text-slate-500">
                {mode === 'repair' ? 'OFFICIAL SERVICE JOB CARD' : 'TAX INVOICE & WARRANTY RECEIPT'}
              </p>
            </div>

            {mode === 'sale' ? (
              <>
                {/* Invoice Metadata */}
                <div className="grid grid-cols-2 gap-2 text-[11px] border-b border-dashed border-slate-300 pb-3 mb-3">
                  <div>
                    <p>
                      <span className="font-semibold">Invoice:</span>{' '}
                      <span className="font-mono font-bold">{data.invoice_no}</span>
                    </p>
                    <p>
                      <span className="font-semibold">Customer:</span>{' '}
                      {data.customer_name || 'Walk-in Customer'}
                    </p>
                    {data.customer_phone ? (
                      <p>
                        <span className="font-semibold">Phone:</span> {data.customer_phone}
                      </p>
                    ) : null}
                  </div>
                  <div className="text-right">
                    <p>
                      <span className="font-semibold">Date:</span> {formatDateTime(data.created_at)}
                    </p>
                    <p>
                      <span className="font-semibold">Payment:</span> {data.payment_method}
                    </p>
                  </div>
                </div>

                {/* Items Table */}
                <table className="w-full text-left border-collapse mb-3">
                  <thead>
                    <tr className="border-b border-slate-300 text-[11px] uppercase text-slate-600">
                      <th className="py-1.5 pr-2">Item / S/N / Warranty</th>
                      <th className="py-1.5 px-1 text-center">Qty</th>
                      <th className="py-1.5 px-1 text-right">Unit</th>
                      <th className="py-1.5 pl-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {(data.items || []).map((item, idx) => (
                      <tr key={item.id || idx} className="align-top">
                        <td className="py-2 pr-2">
                          <div className="font-semibold text-slate-900">
                            {item.product_name || `Product #${item.product_id}`}
                          </div>
                          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-slate-600 mt-0.5">
                            {item.serial_number ? (
                              <span className="font-mono font-semibold text-slate-800">
                                S/N: {item.serial_number}
                              </span>
                            ) : null}
                            <span>
                              Warranty:{' '}
                              {item.warranty_months > 0
                                ? `${item.warranty_months} Months`
                                : 'No Warranty'}
                            </span>
                          </div>
                        </td>
                        <td className="py-2 px-1 text-center font-mono">{item.qty}</td>
                        <td className="py-2 px-1 text-right font-mono">
                          {formatMoney(item.unit_price, currency)}
                        </td>
                        <td className="py-2 pl-2 text-right font-mono font-semibold">
                          {formatMoney(item.qty * item.unit_price, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {/* Totals */}
                <div className="border-t-2 border-dashed border-slate-300 pt-3 space-y-1 text-xs">
                  <div className="flex justify-between text-slate-600">
                    <span>Subtotal</span>
                    <span className="font-mono">
                      {formatMoney(
                        data.subtotal !== undefined
                          ? data.subtotal
                          : Number(data.total_amount || 0) + Number(data.discount || 0),
                        currency
                      )}
                    </span>
                  </div>
                  {Number(data.discount) > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>Discount</span>
                      <span className="font-mono">-{formatMoney(data.discount, currency)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm font-bold text-slate-950 pt-1 border-t border-slate-200">
                    <span>GRAND TOTAL</span>
                    <span className="font-mono">{formatMoney(data.total_amount, currency)}</span>
                  </div>

                  {data.cash_received !== undefined && Number(data.cash_received) > 0 && (
                    <>
                      <div className="flex justify-between text-slate-600 pt-1">
                        <span>Amount Tendered</span>
                        <span className="font-mono">
                          {formatMoney(data.cash_received, currency)}
                        </span>
                      </div>
                      <div className="flex justify-between font-semibold text-slate-800">
                        <span>Change / Balance</span>
                        <span className="font-mono">
                          {formatMoney(
                            Math.max(0, Number(data.cash_received) - Number(data.total_amount)),
                            currency
                          )}
                        </span>
                      </div>
                    </>
                  )}
                </div>

                {/* Warranty Note */}
                <div className="mt-5 pt-3 border-t border-dashed border-slate-300 text-[10px] text-slate-500 space-y-1">
                  <div className="flex items-center gap-1 font-semibold text-slate-700">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    WARRANTY TERMS &amp; CONDITIONS
                  </div>
                  <p>
                    1. Please retain this original invoice for warranty claims. Warranty covers
                    manufacturing defects only (excludes burn marks, liquid, or physical damage).
                  </p>
                  <p className="text-center font-medium text-slate-700 pt-1">
                    Thank you for your business!
                  </p>
                </div>
              </>
            ) : (
              /* Repair Job Card Receipt */
              <>
                <div className="grid grid-cols-2 gap-2 text-[11px] border-b border-dashed border-slate-300 pb-3 mb-3">
                  <div>
                    <p>
                      <span className="font-semibold">Job No:</span>{' '}
                      <span className="font-mono font-bold">{data.job_no}</span>
                    </p>
                    <p>
                      <span className="font-semibold">Customer:</span> {data.customer_name}
                    </p>
                    {data.customer_phone && (
                      <p>
                        <span className="font-semibold">Phone:</span> {data.customer_phone}
                      </p>
                    )}
                  </div>
                  <div className="text-right">
                    <p>
                      <span className="font-semibold">Received:</span>{' '}
                      {formatDateTime(data.created_at)}
                    </p>
                    <p>
                      <span className="font-semibold">Status:</span>{' '}
                      <span className="font-bold uppercase">{data.status}</span>
                    </p>
                  </div>
                </div>

                <div className="space-y-3 py-2">
                  <div className="p-3 rounded-lg bg-slate-100 border border-slate-200">
                    <div className="text-[10px] uppercase font-bold text-slate-500">
                      Device / Equipment
                    </div>
                    <div className="text-sm font-semibold text-slate-900 mt-0.5">{data.device}</div>
                  </div>

                  <div className="p-3 rounded-lg bg-slate-100 border border-slate-200">
                    <div className="text-[10px] uppercase font-bold text-slate-500">
                      Reported Fault / Issue Description
                    </div>
                    <div className="text-xs text-slate-800 mt-0.5 whitespace-pre-wrap">
                      {data.issue}
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t-2 border-dashed border-slate-300 text-sm font-bold">
                    <span>Estimated Repair Charge</span>
                    <span className="font-mono">{formatMoney(data.estimated_cost, currency)}</span>
                  </div>
                </div>

                <div className="mt-5 pt-3 border-t border-dashed border-slate-300 text-[10px] text-slate-500 space-y-1">
                  <div className="flex items-center gap-1 font-semibold text-slate-700">
                    <Wrench className="w-3.5 h-3.5" />
                    SERVICE TERMS
                  </div>
                  <p>
                    1. Customers are responsible for backing up personal data prior to repair.
                    <br />
                    2. Please present this job card when collecting your device. Devices uncollected
                    after 60 days may incur storage charges.
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
