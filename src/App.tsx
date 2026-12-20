import { useState, useEffect, useCallback, type ChangeEvent } from 'react';
import {
  ShoppingCart,
  Package,
  Wrench,
  ShieldCheck,
  BarChart3,
  Cpu,
  Database,
  type LucideIcon,
} from 'lucide-react';
import { getStoredCurrency, setStoredCurrency } from './lib/format';
import ToastContainer, { type ToastMessage, type ToastType } from './components/Toast';
import ReceiptModal, { type ReceiptModalTarget } from './components/ReceiptModal';
import PosBillingPage from './pages/PosBillingPage';
import InventoryPage from './pages/InventoryPage';
import RepairsPage from './pages/RepairsPage';
import SalesWarrantyPage from './pages/SalesWarrantyPage';
import ReportsPage from './pages/ReportsPage';
import type { CartLine, PaymentMethod, Repair, Sale, SystemInfo } from './types/pos';

type TabId = 'pos' | 'inventory' | 'repairs' | 'sales' | 'reports';

interface NavItem {
  id: TabId;
  label: string;
  shortcut: string;
  icon: LucideIcon;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'pos', label: 'POS Billing', shortcut: 'F1', icon: ShoppingCart },
  { id: 'inventory', label: 'Inventory', shortcut: 'F2', icon: Package },
  { id: 'repairs', label: 'Repairs / Job Cards', shortcut: 'F3', icon: Wrench },
  { id: 'sales', label: 'Sales & Warranty', shortcut: 'F4', icon: ShieldCheck },
  { id: 'reports', label: 'Profit Reports', shortcut: 'F5', icon: BarChart3 },
];

const CURRENCIES = ['$', 'Rs.', '₹', '€', '£'] as const;

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('pos');
  const [currency, setCurrency] = useState<string>(() => getStoredCurrency());
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);
  const [badges, setBadges] = useState<{ lowStock: number; openRepairs: number }>({
    lowStock: 0,
    openRepairs: 0,
  });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [receiptState, setReceiptState] = useState<ReceiptModalTarget | null>(null);

  // Lifted POS Billing Cart & Checkout state (persists across F1–F5 tab navigation)
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Cash');
  const [discountInput, setDiscountInput] = useState<string>('');
  const [cashReceivedInput, setCashReceivedInput] = useState<string>('');

  const clearBillingCart = useCallback(() => {
    setCart([]);
    setCustomerName('');
    setCustomerPhone('');
    setPaymentMethod('Cash');
    setDiscountInput('');
    setCashReceivedInput('');
  }, []);

  const cartItemCount = cart.reduce((sum, item) => sum + item.qty, 0);

  const notify = useCallback((message: string, type: ToastType = 'success') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshBadges = useCallback(async () => {
    if (!window.api) return;
    try {
      const [products, repairs] = await Promise.all([
        window.api.getProducts({}),
        window.api.getRepairs({ status: 'All' }),
      ]);
      const lowStock = (products || []).filter((p) => p.stock_qty <= 5).length;
      const openRepairs = (repairs || []).filter((r) => r.status !== 'Delivered').length;
      setBadges({ lowStock, openRepairs });
    } catch {
      // ignore badge refresh error
    }
  }, []);

  useEffect(() => {
    if (!window.api) return;

    window.api
      .getSystemInfo()
      .then((info) => setSystemInfo(info))
      .catch(() => {});
    void refreshBadges();

    const unsubInventory = window.api.onInventoryUpdated(({ action, product }) => {
      void refreshBadges();
      notify(
        `Phone Inventory: ${action === 'created' ? 'Added' : 'Updated'} "${product.name}" (Stock: ${product.stock_qty})`,
        'success'
      );
    });

    return () => {
      unsubInventory();
    };
  }, [refreshBadges, notify]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && receiptState) {
        setReceiptState(null);
        return;
      }
      if (e.key === 'F1') {
        e.preventDefault();
        setActiveTab('pos');
      } else if (e.key === 'F2') {
        e.preventDefault();
        setActiveTab('inventory');
      } else if (e.key === 'F3') {
        e.preventDefault();
        setActiveTab('repairs');
      } else if (e.key === 'F4') {
        e.preventDefault();
        setActiveTab('sales');
      } else if (e.key === 'F5') {
        e.preventDefault();
        setActiveTab('reports');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [receiptState]);

  const handleCurrencyChange = (e: ChangeEvent<HTMLSelectElement>) => {
    const next = e.target.value;
    setCurrency(next);
    setStoredCurrency(next);
  };

  const openSaleReceipt = useCallback((data: Sale, autoPrint = false) => {
    setReceiptState({ mode: 'sale', data, autoPrint });
  }, []);

  const openRepairReceipt = useCallback((data: Repair, autoPrint = false) => {
    setReceiptState({ mode: 'repair', data, autoPrint });
  }, []);

  return (
    <div className="flex h-screen w-screen bg-zinc-900 text-zinc-100 overflow-hidden">
      {/* Sidebar */}
      <aside className="no-print w-64 shrink-0 bg-[#141417] border-r border-zinc-800 flex flex-col justify-between">
        <div>
          {/* Brand Header */}
          <div className="px-5 py-4 border-b border-zinc-800 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center text-white">
              <Cpu className="w-4 h-4 stroke-[2.2]" />
            </div>
            <div className="min-w-0">
              <h1 className="font-semibold text-sm tracking-tight text-zinc-100 truncate">
                BR Computer POS
              </h1>
              <p className="text-[11px] text-zinc-400 truncate">Offline Shop &amp; Service Desk</p>
            </div>
          </div>

          {/* Navigation Links */}
          <nav className="p-2.5 space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              const badgeCount =
                item.id === 'pos'
                  ? cartItemCount
                  : item.id === 'inventory'
                  ? badges.lowStock
                  : item.id === 'repairs'
                  ? badges.openRepairs
                  : 0;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-zinc-800 text-zinc-100 border border-zinc-700/80'
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50 border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-blue-400' : 'text-zinc-500'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>

                  <span className="flex items-center gap-1.5">
                    {badgeCount > 0 && (
                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-semibold rounded-md ${
                          item.id === 'inventory'
                            ? 'bg-amber-950/70 text-amber-300/90 border border-amber-800/50'
                            : 'bg-blue-950/70 text-blue-300/90 border border-blue-800/50'
                        }`}
                      >
                        {badgeCount}
                      </span>
                    )}
                    <span className="text-[10px] font-mono text-zinc-500 bg-zinc-800/80 px-1.5 py-0.5 rounded border border-zinc-700/50">
                      {item.shortcut}
                    </span>
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Footer Info & Currency */}
        <div className="p-3.5 border-t border-zinc-800 space-y-2.5 text-xs">
          <div className="flex items-center justify-between bg-zinc-800/60 px-3 py-2 rounded-lg border border-zinc-700/60">
            <span className="text-zinc-400 font-medium">Currency</span>
            <select
              value={currency}
              onChange={handleCurrencyChange}
              className="bg-zinc-900 border border-zinc-700 rounded-md px-2 py-0.5 text-xs font-semibold text-zinc-200 focus:outline-none focus:border-blue-500"
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div
            className="px-3 py-2 rounded-lg bg-zinc-800/40 border border-zinc-800 space-y-1"
            title={systemInfo?.dbPath || 'Local SQLite Database'}
          >
            <div className="flex items-center gap-2 text-zinc-300 font-medium">
              <span className="w-2 h-2 rounded-full bg-emerald-500/80 shrink-0" />
              <Database className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span>
                SQLite {systemInfo?.journalMode ? systemInfo.journalMode.toUpperCase() : 'WAL'} •
                Offline
              </span>
            </div>
            {systemInfo?.dbPath && (
              <p className="text-[10px] text-zinc-500 font-mono truncate">{systemInfo.dbPath}</p>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="no-print flex-1 flex flex-col min-w-0 overflow-hidden bg-zinc-900">
        {activeTab === 'pos' && (
          <PosBillingPage
            currency={currency}
            notify={notify}
            cart={cart}
            setCart={setCart}
            customerName={customerName}
            setCustomerName={setCustomerName}
            customerPhone={customerPhone}
            setCustomerPhone={setCustomerPhone}
            paymentMethod={paymentMethod}
            setPaymentMethod={setPaymentMethod}
            discountInput={discountInput}
            setDiscountInput={setDiscountInput}
            cashReceivedInput={cashReceivedInput}
            setCashReceivedInput={setCashReceivedInput}
            onClearCart={clearBillingCart}
            onSaleCompleted={(savedSale, shouldPrint) => {
              void refreshBadges();
              openSaleReceipt(savedSale, shouldPrint);
            }}
          />
        )}

        {activeTab === 'inventory' && (
          <InventoryPage
            currency={currency}
            notify={notify}
            onInventoryChanged={() => void refreshBadges()}
          />
        )}

        {activeTab === 'repairs' && (
          <RepairsPage
            currency={currency}
            notify={notify}
            onRepairsChanged={() => void refreshBadges()}
            onPrintJobCard={(job, autoPrint = false) => openRepairReceipt(job, autoPrint)}
          />
        )}

        {activeTab === 'sales' && (
          <SalesWarrantyPage
            currency={currency}
            notify={notify}
            onPrintInvoice={(sale) => openSaleReceipt(sale, false)}
          />
        )}

        {activeTab === 'reports' && <ReportsPage currency={currency} notify={notify} />}
      </main>

      {/* Printable Receipt / Job Card Preview Modal */}
      {receiptState && (
        <ReceiptModal
          {...receiptState}
          currency={currency}
          onClose={() => setReceiptState(null)}
        />
      )}

      {/* Toast Notifications */}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
