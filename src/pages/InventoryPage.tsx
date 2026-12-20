import { useState, useEffect, useMemo, useCallback, type FormEvent } from 'react';
import {
  Plus,
  Search,
  Edit3,
  PackagePlus,
  Trash2,
  AlertTriangle,
  Sparkles,
  X,
  ShieldCheck,
  Smartphone,
  QrCode,
} from 'lucide-react';
import { formatMoney } from '../lib/format';
import PhoneScannerModal from '../components/PhoneScannerModal';
import type { ToastType } from '../components/Toast';
import type { Product, ProductInput, ScannerStatus } from '../types/pos';

const INITIAL_SCANNER_STATUS: ScannerStatus = {
  running: false,
  url: null,
  ip: null,
  port: null,
  connectedClients: 0,
};

const COMMON_CATEGORIES = [
  'Processors',
  'Motherboards',
  'RAM',
  'Storage',
  'Graphics Cards',
  'Power Supply',
  'Cases & Cooling',
  'Monitors',
  'Laptops',
  'Peripherals',
  'Networking',
  'Cables & Adapters',
  'Cooling & Maintenance',
  'Accessories',
] as const;

interface ProductFormValues {
  barcode: string;
  name: string;
  category: string;
  buying_price: string;
  selling_price: string;
  stock_qty: string;
  warranty_months: string;
}

type ProductFormModalState =
  | { mode: 'add'; form: ProductFormValues }
  | { mode: 'edit'; id: number; form: ProductFormValues };

interface RestockModalState {
  product: Product;
  added_qty: string;
  buying_price: string;
  selling_price: string;
}

interface InventoryPageProps {
  currency: string;
  notify: (message: string, type?: ToastType) => void;
  onInventoryChanged?: () => void;
}

const EMPTY_FORM: ProductFormValues = {
  barcode: '',
  name: '',
  category: 'Accessories',
  buying_price: '',
  selling_price: '',
  stock_qty: '0',
  warranty_months: '12',
};

export default function InventoryPage({
  currency,
  notify,
  onInventoryChanged,
}: InventoryPageProps) {
  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [lowStockOnly, setLowStockOnly] = useState<boolean>(false);

  const [formModal, setFormModal] = useState<ProductFormModalState | null>(null);
  const [restockModal, setRestockModal] = useState<RestockModalState | null>(null);
  const [scannerStatus, setScannerStatus] = useState<ScannerStatus>(INITIAL_SCANNER_STATUS);
  const [scannerPanelOpen, setScannerPanelOpen] = useState<boolean>(false);
  const [scannerBusy, setScannerBusy] = useState<boolean>(false);

  const loadProducts = useCallback(async () => {
    try {
      const rows = await window.api.getProducts({});
      setProducts(rows || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load inventory', 'error');
    }
  }, [notify]);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  useEffect(() => {
    if (!window.api) return;

    window.api
      .getScannerStatus()
      .then((st) => {
        if (st) setScannerStatus(st);
      })
      .catch(() => {});

    const unsubStatus = window.api.onScannerStatus((st) => {
      setScannerStatus(st);
      if (!st.running) {
        setScannerPanelOpen(false);
      }
    });

    const unsubInventory = window.api.onInventoryUpdated(() => {
      void loadProducts();
    });

    return () => {
      unsubStatus();
      unsubInventory();
    };
  }, [loadProducts]);

  const handleTogglePhoneScanner = async () => {
    if (scannerBusy) return;
    setScannerBusy(true);
    try {
      if (!scannerStatus.running) {
        const started = await window.api.startScanner();
        setScannerStatus(started);
        setScannerPanelOpen(true);
      } else {
        const stopped = await window.api.stopScanner();
        setScannerStatus(stopped);
        setScannerPanelOpen(false);
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Failed to toggle wireless phone scanner',
        'error'
      );
    } finally {
      setScannerBusy(false);
    }
  };

  const handleTurnOffPhoneScanner = async () => {
    if (!scannerStatus.running || scannerBusy) return;
    setScannerBusy(true);
    try {
      const stopped = await window.api.stopScanner();
      setScannerStatus(stopped);
      setScannerPanelOpen(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to stop wireless phone scanner', 'error');
    } finally {
      setScannerBusy(false);
    }
  };

  const categories = useMemo<string[]>(() => {
    const set = new Set<string>(['All', ...COMMON_CATEGORIES]);
    for (const p of products) {
      if (p.category) set.add(p.category);
    }
    return Array.from(set);
  }, [products]);

  const filteredProducts = useMemo<Product[]>(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (categoryFilter !== 'All' && p.category !== categoryFilter) return false;
      if (lowStockOnly && p.stock_qty > 5) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        (p.category && p.category.toLowerCase().includes(q))
      );
    });
  }, [products, search, categoryFilter, lowStockOnly]);

  const stats = useMemo(() => {
    let totalUnits = 0;
    let lowCount = 0;
    let costValue = 0;
    for (const p of products) {
      totalUnits += p.stock_qty;
      if (p.stock_qty <= 5) lowCount += 1;
      costValue += p.stock_qty * p.buying_price;
    }
    return {
      totalSkus: products.length,
      totalUnits,
      lowCount,
      costValue,
    };
  }, [products]);

  const openAddModal = () => {
    setFormModal({
      mode: 'add',
      form: { ...EMPTY_FORM },
    });
  };

  const openEditModal = (product: Product) => {
    setFormModal({
      mode: 'edit',
      id: product.id,
      form: {
        barcode: product.barcode,
        name: product.name,
        category: product.category || 'Accessories',
        buying_price: String(product.buying_price),
        selling_price: String(product.selling_price),
        stock_qty: String(product.stock_qty),
        warranty_months: String(product.warranty_months || 0),
      },
    });
  };

  const generateBarcode = () => {
    const randomPart = String(Math.floor(100000 + Math.random() * 900000));
    const code = `890${Date.now().toString().slice(-3)}${randomPart}`;
    setFormModal((prev) => (prev ? { ...prev, form: { ...prev.form, barcode: code } } : prev));
  };

  const handleSaveProduct = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!formModal) return;

    const payload: ProductInput = {
      barcode: formModal.form.barcode.trim(),
      name: formModal.form.name.trim(),
      category: formModal.form.category.trim() || 'Accessories',
      buying_price: Number(formModal.form.buying_price),
      selling_price: Number(formModal.form.selling_price),
      stock_qty: Number(formModal.form.stock_qty || 0),
      warranty_months: Number(formModal.form.warranty_months || 0),
    };

    try {
      if (formModal.mode === 'add') {
        await window.api.createProduct(payload);
        notify(`Added "${payload.name}" to inventory`, 'success');
      } else {
        await window.api.updateProduct(formModal.id, payload);
        notify(`Updated "${payload.name}"`, 'success');
      }
      setFormModal(null);
      await loadProducts();
      onInventoryChanged?.();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save product', 'error');
    }
  };

  const openRestockModal = (product: Product) => {
    setRestockModal({
      product,
      added_qty: '5',
      buying_price: String(product.buying_price),
      selling_price: String(product.selling_price),
    });
  };

  const handleConfirmRestock = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!restockModal) return;

    try {
      const updated = await window.api.restockProduct(restockModal.product.id, {
        added_qty: Number(restockModal.added_qty),
        buying_price: Number(restockModal.buying_price),
        selling_price: Number(restockModal.selling_price),
      });
      notify(
        `Restocked "${updated.name}" (+${restockModal.added_qty}). New stock: ${updated.stock_qty}`,
        'success'
      );
      setRestockModal(null);
      await loadProducts();
      onInventoryChanged?.();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Restock failed', 'error');
    }
  };

  const handleDeleteProduct = async (product: Product) => {
    const confirmed = window.confirm(
      `Delete "${product.name}" from inventory?\n(Note: Products linked to historical invoices cannot be deleted.)`
    );
    if (!confirmed) return;

    try {
      await window.api.deleteProduct(product.id);
      notify(`Deleted "${product.name}"`, 'success');
      await loadProducts();
      onInventoryChanged?.();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Cannot delete product', 'error');
    }
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden p-5 space-y-4">
      {/* Header & Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-zinc-100">Inventory &amp; Stock Control</h2>
          <p className="text-xs text-zinc-400">
            Manage computer parts, barcodes, warranty terms, and quick stock replenishment
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {/* Phone Scanner ON/OFF Switch for Mobile Inventory Mode */}
          <div className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700/80">
            <Smartphone
              className={`w-3.5 h-3.5 ${
                scannerStatus.running ? 'text-blue-400' : 'text-zinc-500'
              }`}
            />
            <span className="text-[11px] font-medium text-zinc-300 select-none">
              Phone Scanner
            </span>

            {scannerStatus.running && (
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  scannerStatus.connectedClients > 0
                    ? 'bg-emerald-400'
                    : 'bg-amber-400 animate-pulse'
                }`}
              />
            )}

            <button
              type="button"
              role="switch"
              aria-checked={scannerStatus.running}
              aria-label="Toggle Wireless Phone Barcode Scanner"
              disabled={scannerBusy}
              onClick={() => void handleTogglePhoneScanner()}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none disabled:opacity-50 ${
                scannerStatus.running ? 'bg-blue-600' : 'bg-zinc-700'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                  scannerStatus.running ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>

            {scannerStatus.running && (
              <button
                type="button"
                onClick={() => setScannerPanelOpen(true)}
                className="p-1 rounded hover:bg-zinc-700 text-zinc-300 hover:text-zinc-100 transition-colors"
                title="Show Phone Scanner QR Code"
              >
                <QrCode className="w-3.5 h-3.5 text-blue-400" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs border border-blue-500/40 shadow-sm transition-colors"
          >
            <Plus className="w-4 h-4" />
            Add New Product
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-xl bg-zinc-800/75 border border-zinc-700/70">
          <div className="text-[11px] text-zinc-400">Total Products (SKUs)</div>
          <div className="text-lg font-bold font-mono text-zinc-100 mt-0.5">{stats.totalSkus}</div>
        </div>
        <div className="p-3.5 rounded-xl bg-zinc-800/75 border border-zinc-700/70">
          <div className="text-[11px] text-zinc-400">Total Units in Stock</div>
          <div className="text-lg font-bold font-mono text-zinc-100 mt-0.5">{stats.totalUnits}</div>
        </div>
        <div className="p-3.5 rounded-xl bg-zinc-800/75 border border-zinc-700/70">
          <div className="text-[11px] text-zinc-400">Low / Out of Stock (≤ 5)</div>
          <div className="text-lg font-bold font-mono text-amber-300/90 mt-0.5">
            {stats.lowCount}
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-zinc-800/75 border border-zinc-700/70">
          <div className="text-[11px] text-zinc-400">Inventory Cost Valuation</div>
          <div className="text-lg font-bold font-mono text-zinc-100 mt-0.5">
            {formatMoney(stats.costValue, currency)}
          </div>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by barcode, product name, or category..."
            className="w-full pl-10 pr-4 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700/80 focus:border-blue-500 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none"
          />
        </div>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="px-3.5 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700/80 text-xs text-zinc-200 focus:outline-none focus:border-blue-500"
        >
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat === 'All' ? 'All Categories' : cat}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => setLowStockOnly((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors ${
            lowStockOnly
              ? 'bg-amber-950/60 text-amber-300 border-amber-800/60'
              : 'bg-zinc-800/80 text-zinc-300 border-zinc-700/80 hover:border-zinc-600'
          }`}
        >
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400/90" />
          Low Stock Only ({stats.lowCount})
        </button>
      </div>

      {/* Inventory Table */}
      <div className="flex-1 overflow-auto rounded-xl border border-zinc-800 bg-zinc-800/40">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="sticky top-0 bg-zinc-800 border-b border-zinc-700/80 text-[11px] uppercase text-zinc-400 z-10">
            <tr>
              <th className="py-3 px-4">Barcode</th>
              <th className="py-3 px-4">Product Name</th>
              <th className="py-3 px-3">Category</th>
              <th className="py-3 px-3 text-right">Buying</th>
              <th className="py-3 px-3 text-right">Selling</th>
              <th className="py-3 px-3 text-center">Warranty</th>
              <th className="py-3 px-3 text-center">Stock Status</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800">
            {filteredProducts.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-12 text-center text-zinc-500">
                  No products match your filter criteria.
                </td>
              </tr>
            ) : (
              filteredProducts.map((p) => {
                const isOut = p.stock_qty <= 0;
                const isLow = p.stock_qty > 0 && p.stock_qty <= 5;
                const unitMargin = p.selling_price - p.buying_price;

                return (
                  <tr key={p.id} className="hover:bg-zinc-800/60 transition-colors">
                    <td className="py-3 px-4 font-mono text-zinc-300">{p.barcode}</td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-zinc-100">{p.name}</div>
                      <div className="text-[10px] text-zinc-500">
                        Unit profit: {formatMoney(unitMargin, currency)}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <span className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700/60 text-[11px]">
                        {p.category}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-zinc-400">
                      {formatMoney(p.buying_price, currency)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-semibold text-zinc-100">
                      {formatMoney(p.selling_price, currency)}
                    </td>
                    <td className="py-3 px-3 text-center text-zinc-300">
                      {p.warranty_months > 0 ? (
                        <span className="inline-flex items-center gap-1 text-[11px] text-zinc-300">
                          <ShieldCheck className="w-3.5 h-3.5 text-zinc-400" />
                          {p.warranty_months}m
                        </span>
                      ) : (
                        <span className="text-zinc-600">—</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-center">
                      {isOut ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-medium bg-rose-950/60 text-rose-300/90 border border-rose-800/50">
                          Out of Stock (0)
                        </span>
                      ) : isLow ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-medium bg-amber-950/60 text-amber-300/90 border border-amber-800/50">
                          Low Stock ({p.stock_qty})
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-medium bg-emerald-950/45 text-emerald-300/85 border border-emerald-800/40">
                          {p.stock_qty} in stock
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openRestockModal(p)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 font-medium text-[11px] transition-colors"
                          title="Quick Restock"
                        >
                          <PackagePlus className="w-3.5 h-3.5 text-emerald-400/90" />
                          +Stock
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(p)}
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-zinc-100 border border-zinc-700 transition-colors"
                          title="Edit Product"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteProduct(p)}
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-rose-950/60 text-zinc-400 hover:text-rose-300 border border-zinc-700 hover:border-rose-800/60 transition-colors"
                          title="Delete Product"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* ADD / EDIT PRODUCT MODAL */}
      {formModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg bg-zinc-900 border border-zinc-700 rounded-2xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800 bg-zinc-800/70">
              <h3 className="font-semibold text-sm text-zinc-100">
                {formModal.mode === 'add' ? 'Add New Product' : 'Edit Product Details'}
              </h3>
              <button
                type="button"
                onClick={() => setFormModal(null)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveProduct(e)} className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="block text-zinc-300 font-medium mb-1">Barcode *</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    autoFocus
                    value={formModal.form.barcode}
                    onChange={(e) =>
                      setFormModal({
                        ...formModal,
                        form: { ...formModal.form, barcode: e.target.value },
                      })
                    }
                    placeholder="Scan or enter barcode"
                    className="flex-1 px-3 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 font-mono text-zinc-100 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={generateBarcode}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-200 font-medium transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-blue-400" />
                    Auto-Gen
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-zinc-300 font-medium mb-1">Product Name *</label>
                <input
                  type="text"
                  required
                  value={formModal.form.name}
                  onChange={(e) =>
                    setFormModal({
                      ...formModal,
                      form: { ...formModal.form, name: e.target.value },
                    })
                  }
                  placeholder="e.g. Samsung 990 PRO 1TB NVMe M.2 SSD"
                  className="w-full px-3 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 text-zinc-100 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-zinc-300 font-medium mb-1">Category</label>
                  <input
                    list="pos-categories"
                    value={formModal.form.category}
                    onChange={(e) =>
                      setFormModal({
                        ...formModal,
                        form: { ...formModal.form, category: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 text-zinc-100 focus:outline-none"
                  />
                  <datalist id="pos-categories">
                    {COMMON_CATEGORIES.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-zinc-300 font-medium mb-1">Warranty (Months)</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={formModal.form.warranty_months}
                    onChange={(e) =>
                      setFormModal({
                        ...formModal,
                        form: { ...formModal.form, warranty_months: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 font-mono text-zinc-100 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-zinc-300 font-medium mb-1">
                    Buying Price ({currency}) *
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="0.01"
                    value={formModal.form.buying_price}
                    onChange={(e) =>
                      setFormModal({
                        ...formModal,
                        form: { ...formModal.form, buying_price: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 font-mono text-zinc-100 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-zinc-300 font-medium mb-1">
                    Selling Price ({currency}) *
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="0.01"
                    value={formModal.form.selling_price}
                    onChange={(e) =>
                      setFormModal({
                        ...formModal,
                        form: { ...formModal.form, selling_price: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 font-mono text-zinc-100 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-zinc-300 font-medium mb-1">Stock Qty *</label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="1"
                    value={formModal.form.stock_qty}
                    onChange={(e) =>
                      setFormModal({
                        ...formModal,
                        form: { ...formModal.form, stock_qty: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 font-mono text-zinc-100 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={() => setFormModal(null)}
                  className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border border-zinc-700 font-medium transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold transition-colors"
                >
                  {formModal.mode === 'add' ? 'Save Product' : 'Update Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* +STOCK QUICK RESTOCK MODAL */}
      {restockModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-zinc-900 border border-zinc-700 rounded-2xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800 bg-zinc-800/70">
              <h3 className="font-semibold text-sm text-zinc-100 flex items-center gap-2">
                <PackagePlus className="w-4 h-4 text-emerald-400" />
                Restock Product
              </h3>
              <button
                type="button"
                onClick={() => setRestockModal(null)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleConfirmRestock(e)}
              className="p-5 space-y-4 text-xs"
            >
              <div className="p-3 rounded-xl bg-zinc-800/70 border border-zinc-700/70">
                <div className="font-medium text-zinc-100">{restockModal.product.name}</div>
                <div className="text-zinc-400 mt-0.5">
                  Current Stock:{' '}
                  <span className="font-mono font-bold text-zinc-100">
                    {restockModal.product.stock_qty}
                  </span>{' '}
                  • Barcode: <span className="font-mono">{restockModal.product.barcode}</span>
                </div>
              </div>

              <div>
                <label className="block text-zinc-300 font-medium mb-1">
                  Quantity to Add (+Stock) *
                </label>
                <input
                  type="number"
                  required
                  autoFocus
                  min="1"
                  step="1"
                  value={restockModal.added_qty}
                  onChange={(e) =>
                    setRestockModal({ ...restockModal, added_qty: e.target.value })
                  }
                  className="w-full px-3 py-2.5 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 font-mono text-base font-bold text-zinc-100 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-zinc-400 mb-1">Buying Price ({currency})</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={restockModal.buying_price}
                    onChange={(e) =>
                      setRestockModal({ ...restockModal, buying_price: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 font-mono text-zinc-100 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-zinc-400 mb-1">Selling Price ({currency})</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={restockModal.selling_price}
                    onChange={(e) =>
                      setRestockModal({ ...restockModal, selling_price: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 font-mono text-zinc-100 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={() => setRestockModal(null)}
                  className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border border-zinc-700 font-medium transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold transition-colors"
                >
                  Confirm +Stock
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {scannerPanelOpen && scannerStatus.running && (
        <PhoneScannerModal
          status={scannerStatus}
          lastScannedBarcode={null}
          onClosePanel={() => setScannerPanelOpen(false)}
          onTurnOffScanner={() => void handleTurnOffPhoneScanner()}
        />
      )}
    </div>
  );
}
