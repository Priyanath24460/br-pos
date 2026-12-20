import {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
  type Dispatch,
  type SetStateAction,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  Barcode,
  Search,
  Trash2,
  Plus,
  Minus,
  Printer,
  Save,
  Split,
  User,
  Phone,
  Calculator,
  ShieldCheck,
  RotateCcw,
  Smartphone,
  QrCode,
} from 'lucide-react';
import { formatMoney } from '../lib/format';
import PhoneScannerModal from '../components/PhoneScannerModal';
import type { ToastType } from '../components/Toast';
import type { CartLine, PaymentMethod, Product, Sale, ScannerStatus } from '../types/pos';

const PAYMENT_METHODS: PaymentMethod[] = ['Cash', 'Card', 'Bank Transfer', 'QR / Mobile'];

const INITIAL_SCANNER_STATUS: ScannerStatus = {
  running: false,
  url: null,
  ip: null,
  port: null,
  connectedClients: 0,
};

interface PosBillingPageProps {
  currency: string;
  notify: (message: string, type?: ToastType) => void;
  cart: CartLine[];
  setCart: Dispatch<SetStateAction<CartLine[]>>;
  customerName: string;
  setCustomerName: Dispatch<SetStateAction<string>>;
  customerPhone: string;
  setCustomerPhone: Dispatch<SetStateAction<string>>;
  paymentMethod: PaymentMethod;
  setPaymentMethod: Dispatch<SetStateAction<PaymentMethod>>;
  discountInput: string;
  setDiscountInput: Dispatch<SetStateAction<string>>;
  cashReceivedInput: string;
  setCashReceivedInput: Dispatch<SetStateAction<string>>;
  onClearCart: () => void;
  onSaleCompleted: (savedSale: Sale, shouldPrint: boolean) => void;
}

function makeLineId(): string {
  return `line-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function PosBillingPage({
  currency,
  notify,
  cart,
  setCart,
  customerName,
  setCustomerName,
  customerPhone,
  setCustomerPhone,
  paymentMethod,
  setPaymentMethod,
  discountInput,
  setDiscountInput,
  cashReceivedInput,
  setCashReceivedInput,
  onClearCart,
  onSaleCompleted,
}: PosBillingPageProps) {
  const [products, setProducts] = useState<Product[]>([]);
  const [catalogSearch, setCatalogSearch] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [barcodeInput, setBarcodeInput] = useState<string>('');

  // Wireless Phone Camera Barcode Scanner state (default: OFF)
  const [scannerStatus, setScannerStatus] = useState<ScannerStatus>(INITIAL_SCANNER_STATUS);
  const [scannerPanelOpen, setScannerPanelOpen] = useState<boolean>(false);
  const [scannerBusy, setScannerBusy] = useState<boolean>(false);
  const [lastPhoneBarcode, setLastPhoneBarcode] = useState<string | null>(null);

  const [isSaving, setIsSaving] = useState<boolean>(false);

  const barcodeRef = useRef<HTMLInputElement | null>(null);
  const productsRef = useRef<Product[]>(products);
  const cartRef = useRef<CartLine[]>(cart);

  productsRef.current = products;
  cartRef.current = cart;

  const loadProducts = useCallback(async () => {
    try {
      const list = await window.api.getProducts({});
      setProducts(list || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load products', 'error');
    }
  }, [notify]);

  useEffect(() => {
    void loadProducts();
    barcodeRef.current?.focus();
  }, [loadProducts]);

  const categories = useMemo<string[]>(() => {
    const set = new Set<string>(['All']);
    for (const p of products) {
      if (p.category) set.add(p.category);
    }
    return Array.from(set);
  }, [products]);

  const filteredProducts = useMemo<Product[]>(() => {
    const q = catalogSearch.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategory !== 'All' && p.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        (p.category && p.category.toLowerCase().includes(q))
      );
    });
  }, [products, catalogSearch, selectedCategory]);

  // Compute total qty in cart per product_id
  const qtyInCartByProduct = useMemo<Map<number, number>>(() => {
    const map = new Map<number, number>();
    for (const item of cart) {
      map.set(item.product_id, (map.get(item.product_id) || 0) + item.qty);
    }
    return map;
  }, [cart]);

  const addProductToCart = useCallback(
    (product: Product | null) => {
      if (!product) return;

      const currentInCart = cartRef.current.reduce(
        (sum, i) => (i.product_id === product.id ? sum + i.qty : sum),
        0
      );

      if (product.stock_qty <= 0) {
        notify(`"${product.name}" is out of stock!`, 'error');
        return;
      }

      if (currentInCart >= product.stock_qty) {
        notify(
          `Maximum available stock (${product.stock_qty}) for "${product.name}" is already in the cart.`,
          'warning'
        );
        return;
      }

      setCart((prev) => {
        const alreadyInPrev = prev.reduce(
          (sum, i) => (i.product_id === product.id ? sum + i.qty : sum),
          0
        );
        if (alreadyInPrev >= product.stock_qty) {
          return prev;
        }

        const mergeIndex = prev.findIndex(
          (line) => line.product_id === product.id && !line.serial_number.trim()
        );

        if (mergeIndex !== -1) {
          const updated = [...prev];
          const existing = updated[mergeIndex];
          if (existing) {
            updated[mergeIndex] = {
              ...existing,
              qty: existing.qty + 1,
            };
          }
          return updated;
        }

        return [
          ...prev,
          {
            lineId: makeLineId(),
            product_id: product.id,
            barcode: product.barcode,
            name: product.name,
            category: product.category,
            qty: 1,
            unit_price: Number(product.selling_price),
            buying_price: Number(product.buying_price),
            warranty_months: Number(product.warranty_months || 0),
            max_stock: Number(product.stock_qty),
            serial_number: '',
          },
        ];
      });
    },
    [notify, setCart]
  );

  // Shared reusable barcode lookup & add-to-cart function used by BOTH USB scanner and Phone Camera scanner
  const addProductByBarcode = useCallback(
    async (code: string): Promise<boolean> => {
      const cleanCode = code.trim();
      if (!cleanCode) return false;

      let found: Product | null =
        productsRef.current.find((p) => p.barcode.toLowerCase() === cleanCode.toLowerCase()) ??
        null;

      if (!found) {
        try {
          found = await window.api.getProductByBarcode(cleanCode);
        } catch {
          found = null;
        }
      }

      if (!found) {
        notify(`No product found for barcode "${cleanCode}"`, 'error');
        return false;
      }

      addProductToCart(found);
      return true;
    },
    [addProductToCart, notify]
  );

  // Sync scanner status & subscribe to wireless phone barcode events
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

    const unsubBarcode = window.api.onScannerBarcode((barcode) => {
      setLastPhoneBarcode(barcode);
      void addProductByBarcode(barcode);
    });

    const unsubInventory = window.api.onInventoryUpdated(() => {
      void loadProducts();
    });

    return () => {
      unsubStatus();
      unsubBarcode();
      unsubInventory();
    };
  }, [addProductByBarcode, loadProducts]);

  // USB Barcode scanner Enter key handler (always active regardless of Phone Scanner toggle state)
  const handleBarcodeKeyDown = async (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();

    const code = barcodeInput.trim();
    if (!code) return;

    await addProductByBarcode(code);
    setBarcodeInput('');
    barcodeRef.current?.focus();
  };

  const handleTogglePhoneScanner = async () => {
    if (scannerBusy) return;
    setScannerBusy(true);

    try {
      if (!scannerStatus.running) {
        const started = await window.api.startScanner();
        setScannerStatus(started);
        setLastPhoneBarcode(null);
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
      barcodeRef.current?.focus();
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
      barcodeRef.current?.focus();
    }
  };

  const updateLineQty = (lineId: string, delta: number) => {
    setCart((prev) => {
      const target = prev.find((l) => l.lineId === lineId);
      if (!target) return prev;

      const product = products.find((p) => p.id === target.product_id);
      const stockLimit = product ? product.stock_qty : target.max_stock;
      const totalForProduct = prev.reduce(
        (sum, l) => (l.product_id === target.product_id ? sum + l.qty : sum),
        0
      );

      const nextQty = target.qty + delta;
      if (nextQty <= 0) {
        return prev.filter((l) => l.lineId !== lineId);
      }

      if (delta > 0 && totalForProduct + delta > stockLimit) {
        notify(`Only ${stockLimit} units available in stock for "${target.name}".`, 'warning');
        return prev;
      }

      return prev.map((l) => (l.lineId === lineId ? { ...l, qty: nextQty } : l));
    });
  };

  const updateLinePrice = (lineId: string, rawValue: string) => {
    const num = rawValue === '' ? 0 : Number(rawValue);
    if (Number.isNaN(num) || num < 0) return;
    setCart((prev) =>
      prev.map((l) => (l.lineId === lineId ? { ...l, unit_price: rawValue === '' ? '' : num } : l))
    );
  };

  const updateLineSerial = (lineId: string, serialValue: string) => {
    setCart((prev) =>
      prev.map((l) => (l.lineId === lineId ? { ...l, serial_number: serialValue } : l))
    );
  };

  // Split a multi-qty line into individual qty=1 rows so each unit can record its own serial number
  const splitLineForSerials = (lineId: string) => {
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.lineId === lineId);
      if (idx === -1) return prev;
      const item = prev[idx];
      if (!item || item.qty <= 1) return prev;

      const splitRows: CartLine[] = Array.from({ length: item.qty }, (_, i) => ({
        ...item,
        lineId: makeLineId(),
        qty: 1,
        serial_number: i === 0 ? item.serial_number : '',
      }));

      const next = [...prev];
      next.splice(idx, 1, ...splitRows);
      return next;
    });
  };

  const removeLine = (lineId: string) => {
    setCart((prev) => prev.filter((l) => l.lineId !== lineId));
  };

  const clearSaleForm = () => {
    onClearCart();
    barcodeRef.current?.focus();
  };

  // Totals & Balance Calculator
  const subtotal = useMemo<number>(() => {
    return Number(
      cart
        .reduce((sum, item) => sum + item.qty * Number(item.unit_price || 0), 0)
        .toFixed(2)
    );
  }, [cart]);

  const discount = useMemo<number>(() => {
    const val = Number(discountInput || 0);
    if (!Number.isFinite(val) || val < 0) return 0;
    return Math.min(val, subtotal);
  }, [discountInput, subtotal]);

  const grandTotal = useMemo<number>(() => {
    return Number(Math.max(0, subtotal - discount).toFixed(2));
  }, [subtotal, discount]);

  const cashReceived = useMemo<number>(() => {
    const val = Number(cashReceivedInput);
    return Number.isFinite(val) && val > 0 ? val : 0;
  }, [cashReceivedInput]);

  const balanceChange = useMemo<number | null>(() => {
    if (!cashReceivedInput || cashReceived <= 0) return null;
    return Number((cashReceived - grandTotal).toFixed(2));
  }, [cashReceivedInput, cashReceived, grandTotal]);

  const handleCompleteSale = async (shouldPrint = true) => {
    if (cart.length === 0) {
      notify('Add at least one product to the bill first.', 'warning');
      barcodeRef.current?.focus();
      return;
    }

    const rawDiscount = Number(discountInput || 0);
    if (rawDiscount > subtotal) {
      notify('Discount cannot exceed subtotal.', 'error');
      return;
    }

    setIsSaving(true);
    try {
      const savedSale = await window.api.createSale({
        customer_name: customerName.trim() || 'Walk-in Customer',
        customer_phone: customerPhone.trim(),
        discount,
        payment_method: paymentMethod,
        items: cart.map((line) => ({
          product_id: line.product_id,
          qty: line.qty,
          unit_price: Number(line.unit_price || 0),
          serial_number: line.serial_number.trim(),
          warranty_months: line.warranty_months,
        })),
      });

      const receiptPayload: Sale = {
        ...savedSale,
        cash_received: cashReceived > 0 ? cashReceived : undefined,
      };

      notify(`Sale saved (${savedSale.invoice_no})`, 'success');
      clearSaleForm();
      await loadProducts();
      onSaleCompleted(receiptPayload, shouldPrint);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save sale.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col lg:flex-row h-full overflow-hidden">
      {/* LEFT PANEL: Barcode Scanner + Phone Scanner Toggle + Quick Product Picker */}
      <div className="w-full lg:w-[45%] border-r border-zinc-800 flex flex-col bg-zinc-900 overflow-hidden">
        {/* Top Barcode Scanner Bar + Phone Scanner ON/OFF Switch */}
        <div className="p-4 border-b border-zinc-800 bg-zinc-800/40 space-y-2.5">
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Barcode className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={barcodeRef}
                type="text"
                value={barcodeInput}
                onChange={(e) => setBarcodeInput(e.target.value)}
                onKeyDown={(e) => void handleBarcodeKeyDown(e)}
                placeholder="Scan barcode & press Enter..."
                className="w-full pl-10 pr-20 py-2.5 rounded-lg bg-zinc-900 border border-zinc-700 focus:border-blue-500 focus:ring-1 focus:ring-blue-500/25 text-sm font-mono text-zinc-100 placeholder-zinc-500 focus:outline-none transition-colors"
              />
              <span className="absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[10px] font-mono font-medium uppercase rounded bg-zinc-800 text-zinc-400 border border-zinc-700">
                Enter ↵
              </span>
            </div>

            {/* Phone Scanner ON/OFF Toggle Control */}
            <div className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-zinc-900 border border-zinc-700 shrink-0">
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
                  title={
                    scannerStatus.connectedClients > 0
                      ? `Connected (${scannerStatus.connectedClients})`
                      : 'Waiting for phone connection'
                  }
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
                  className="p-1 rounded hover:bg-zinc-800 text-zinc-300 hover:text-zinc-100 transition-colors"
                  title="Show Phone Scanner QR Code & Connection Status"
                >
                  <QrCode className="w-3.5 h-3.5 text-blue-400" />
                </button>
              )}
            </div>
          </div>

          {/* Search & Category Filter */}
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                placeholder="Search products by name or code..."
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700/80 focus:border-zinc-500 text-xs text-zinc-200 placeholder-zinc-500 focus:outline-none transition-colors"
              />
            </div>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700/80 text-xs text-zinc-200 focus:outline-none focus:border-zinc-500"
            >
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Product Grid */}
        <div className="flex-1 overflow-y-auto p-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5 content-start">
          {filteredProducts.length === 0 ? (
            <div className="col-span-full py-16 text-center text-zinc-500 text-sm">
              No matching products found.
            </div>
          ) : (
            filteredProducts.map((product) => {
              const inCart = qtyInCartByProduct.get(product.id) || 0;
              const remaining = product.stock_qty - inCart;
              const isOut = remaining <= 0;
              const isLow = product.stock_qty > 0 && product.stock_qty <= 5;

              return (
                <button
                  key={product.id}
                  type="button"
                  disabled={isOut}
                  onClick={() => {
                    addProductToCart(product);
                    barcodeRef.current?.focus();
                  }}
                  className={`text-left p-3 rounded-xl border transition-colors flex flex-col justify-between gap-2.5 ${
                    isOut
                      ? 'bg-zinc-800/30 border-zinc-800 opacity-55 cursor-not-allowed'
                      : 'bg-zinc-800/75 border-zinc-700/70 hover:border-zinc-600 hover:bg-zinc-800'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-1 text-[10px] font-mono text-zinc-400">
                      <span className="truncate">{product.barcode}</span>
                      <span className="px-1.5 py-0.5 rounded bg-zinc-900/80 text-zinc-400 border border-zinc-700/60">
                        {product.category}
                      </span>
                    </div>
                    <div className="font-medium text-xs text-zinc-100 mt-1.5 line-clamp-2 leading-snug">
                      {product.name}
                    </div>
                  </div>

                  <div className="flex items-end justify-between pt-2 border-t border-zinc-700/50">
                    <div>
                      <div className="text-sm font-bold font-mono text-zinc-100">
                        {formatMoney(product.selling_price, currency)}
                      </div>
                      {product.warranty_months > 0 && (
                        <div className="text-[10px] text-zinc-400 flex items-center gap-1 mt-0.5">
                          <ShieldCheck className="w-3 h-3 text-zinc-500" />
                          {product.warranty_months}m warranty
                        </div>
                      )}
                    </div>

                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-medium ${
                        product.stock_qty === 0
                          ? 'bg-rose-950/60 text-rose-300/90 border border-rose-800/50'
                          : isLow
                          ? 'bg-amber-950/60 text-amber-300/90 border border-amber-800/50'
                          : 'bg-emerald-950/45 text-emerald-300/85 border border-emerald-800/40'
                      }`}
                    >
                      {product.stock_qty === 0 ? 'Out' : `${remaining} left`}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* RIGHT PANEL: Active Invoice Cart & Balance Calculator */}
      <div className="flex-1 flex flex-col bg-zinc-900 overflow-hidden">
        {/* Cart Header */}
        <div className="px-5 py-3.5 border-b border-zinc-800 bg-zinc-800/40 flex items-center justify-between">
          <div>
            <h2 className="font-semibold text-sm text-zinc-100">Current Sale / Billing Cart</h2>
            <p className="text-xs text-zinc-400">
              {cart.reduce((s, i) => s + i.qty, 0)} item(s) • Optional Serial Number per unit for
              warranty tracking
            </p>
          </div>
          {(cart.length > 0 ||
            customerName ||
            customerPhone ||
            discountInput ||
            cashReceivedInput) && (
            <button
              type="button"
              onClick={clearSaleForm}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-rose-300 bg-zinc-800 hover:bg-rose-950/50 border border-zinc-700 hover:border-rose-800/60 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Clear Cart
            </button>
          )}
        </div>

        {/* Cart Items List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {cart.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-zinc-500 space-y-2 py-12">
              <Barcode className="w-11 h-11 text-zinc-700 stroke-[1.5]" />
              <p className="text-sm font-medium text-zinc-400">Cart is empty</p>
              <p className="text-xs text-zinc-500">
                Scan a product barcode above (USB or Phone Scanner) or click any product on the left.
              </p>
            </div>
          ) : (
            cart.map((item) => (
              <div
                key={item.lineId}
                className="p-3.5 rounded-xl bg-zinc-800/75 border border-zinc-700/70 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-sm text-zinc-100 truncate">{item.name}</div>
                    <div className="flex items-center gap-2.5 text-[11px] text-zinc-400 mt-0.5">
                      <span className="font-mono">{item.barcode}</span>
                      <span>•</span>
                      <span>
                        {item.warranty_months > 0
                          ? `${item.warranty_months} Months Warranty`
                          : 'No Warranty'}
                      </span>
                    </div>
                  </div>

                  {/* Qty Controls + Unit Price + Line Total */}
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="flex items-center bg-zinc-900 border border-zinc-700 rounded-lg">
                      <button
                        type="button"
                        onClick={() => updateLineQty(item.lineId, -1)}
                        className="p-1.5 text-zinc-400 hover:text-zinc-100 transition-colors"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="px-2.5 text-xs font-mono font-semibold text-zinc-100">
                        {item.qty}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateLineQty(item.lineId, 1)}
                        className="p-1.5 text-zinc-400 hover:text-zinc-100 transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="w-24">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={item.unit_price}
                        onChange={(e) => updateLinePrice(item.lineId, e.target.value)}
                        className="w-full px-2 py-1 rounded-lg bg-zinc-900 border border-zinc-700 focus:border-blue-500 text-right font-mono text-xs text-zinc-100 focus:outline-none"
                        title="Unit Selling Price"
                      />
                    </div>

                    <div className="w-24 text-right font-mono font-bold text-sm text-zinc-100">
                      {formatMoney(item.qty * Number(item.unit_price || 0), currency)}
                    </div>

                    <button
                      type="button"
                      onClick={() => removeLine(item.lineId)}
                      className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-950/40 transition-colors"
                      title="Remove item"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Serial Number Row */}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={item.serial_number}
                    onChange={(e) => updateLineSerial(item.lineId, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        barcodeRef.current?.focus();
                      }
                    }}
                    placeholder="Serial Number (Optional — scan or type S/N for warranty)"
                    className="flex-1 px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700/80 focus:border-blue-500 text-xs font-mono text-zinc-200 placeholder-zinc-500 focus:outline-none"
                  />
                  {item.qty > 1 && (
                    <button
                      type="button"
                      onClick={() => splitLineForSerials(item.lineId)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[11px] font-medium text-zinc-200 border border-zinc-700 transition-colors"
                      title="Split quantity into separate rows so each unit can have its own serial number"
                    >
                      <Split className="w-3 h-3 text-blue-400" />
                      Split {item.qty}x for S/N
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Bottom Checkout, Customer, Discount & Balance Calculator */}
        <div className="border-t border-zinc-800 bg-zinc-800/50 p-4 space-y-3.5">
          {/* Customer & Payment Method Row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="relative">
              <User className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Customer Name (Walk-in)"
                className="w-full pl-8 pr-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700/80 focus:border-blue-500 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none"
              />
            </div>

            <div className="relative">
              <Phone className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="Customer Phone (Optional)"
                className="w-full pl-8 pr-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700/80 focus:border-blue-500 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none"
              />
            </div>

            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700/80 focus:border-blue-500 text-xs font-medium text-zinc-100 focus:outline-none"
            >
              {PAYMENT_METHODS.map((pm) => (
                <option key={pm} value={pm}>
                  Payment: {pm}
                </option>
              ))}
            </select>
          </div>

          {/* Financials + Balance Calculator Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-0.5">
            {/* Balance Calculator Box */}
            <div className="p-3 rounded-xl bg-zinc-900/90 border border-zinc-700/70 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                  <Calculator className="w-3.5 h-3.5 text-zinc-400" />
                  Balance Calculator
                </span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => setCashReceivedInput(grandTotal > 0 ? String(grandTotal) : '')}
                    className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-700/70 text-[10px] font-mono text-zinc-300 transition-colors"
                  >
                    Exact
                  </button>
                  {[10, 50, 100].map((inc) => (
                    <button
                      key={inc}
                      type="button"
                      onClick={() =>
                        setCashReceivedInput(
                          String(Number((Number(cashReceivedInput || 0) + inc).toFixed(2)))
                        )
                      }
                      className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-zinc-700/70 text-[10px] font-mono text-zinc-300 transition-colors"
                    >
                      +{inc}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={cashReceivedInput}
                  onChange={(e) => setCashReceivedInput(e.target.value)}
                  placeholder="Cash Received..."
                  className="w-1/2 px-3 py-1.5 rounded-lg bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 text-xs font-mono text-zinc-100 placeholder-zinc-500 focus:outline-none"
                />
                <div className="flex-1 text-right">
                  <div className="text-[10px] text-zinc-400">
                    {balanceChange !== null && balanceChange < 0 ? 'Amount Short' : 'Change Due'}
                  </div>
                  <div
                    className={`text-sm font-bold font-mono ${
                      balanceChange === null
                        ? 'text-zinc-500'
                        : balanceChange >= 0
                        ? 'text-emerald-400/90'
                        : 'text-rose-400/90'
                    }`}
                  >
                    {balanceChange === null
                      ? formatMoney(0, currency)
                      : formatMoney(Math.abs(balanceChange), currency)}
                  </div>
                </div>
              </div>
            </div>

            {/* Subtotal, Discount & Grand Total */}
            <div className="p-3 rounded-xl bg-zinc-900/90 border border-zinc-700/70 flex flex-col justify-between space-y-1.5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Subtotal</span>
                <span className="font-mono text-zinc-200">{formatMoney(subtotal, currency)}</span>
              </div>

              <div className="flex items-center justify-between text-xs text-zinc-400 gap-2">
                <span>Discount</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={discountInput}
                  onChange={(e) => setDiscountInput(e.target.value)}
                  placeholder="0.00"
                  className="w-28 px-2.5 py-1 rounded-md bg-zinc-800/80 border border-zinc-700 focus:border-blue-500 text-right font-mono text-xs text-zinc-200 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between pt-1.5 border-t border-zinc-800">
                <span className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  Total Payable
                </span>
                <span className="text-lg font-bold font-mono text-zinc-100">
                  {formatMoney(grandTotal, currency)}
                </span>
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={isSaving || cart.length === 0}
              onClick={() => void handleCompleteSale(false)}
              className="px-4 py-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 font-medium text-xs inline-flex items-center justify-center gap-2 border border-zinc-700 disabled:bg-zinc-800/60 disabled:hover:bg-zinc-800/60 disabled:text-zinc-500 disabled:border-zinc-800 disabled:cursor-not-allowed transition-colors"
            >
              <Save className="w-4 h-4" />
              Save Only
            </button>

            <button
              type="button"
              disabled={isSaving || cart.length === 0}
              onClick={() => void handleCompleteSale(true)}
              className="flex-1 py-2.5 px-5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 border border-blue-500/40 shadow-sm disabled:bg-zinc-800 disabled:hover:bg-zinc-800 disabled:text-zinc-400 disabled:border-zinc-700 disabled:shadow-none disabled:cursor-not-allowed transition-colors"
            >
              <Printer className="w-4 h-4" />
              {isSaving ? 'Processing Sale...' : 'Save & Print Invoice'}
            </button>
          </div>
        </div>
      </div>

      {/* Phone Scanner QR Code & Connection Status Modal */}
      {scannerPanelOpen && scannerStatus.running && (
        <PhoneScannerModal
          status={scannerStatus}
          lastScannedBarcode={lastPhoneBarcode}
          onClosePanel={() => {
            setScannerPanelOpen(false);
            barcodeRef.current?.focus();
          }}
          onTurnOffScanner={() => void handleTurnOffPhoneScanner()}
        />
      )}
    </div>
  );
}
