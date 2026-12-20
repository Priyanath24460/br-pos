export type PaymentMethod = 'Cash' | 'Card' | 'Bank Transfer' | 'QR / Mobile' | (string & {});

export type RepairStatus = 'Pending' | 'Ready' | 'Delivered';

export type WarrantyStatus = 'Active' | 'Expired' | 'No Warranty' | 'Unknown';

export interface Product {
  id: number;
  barcode: string;
  name: string;
  category: string;
  buying_price: number;
  selling_price: number;
  stock_qty: number;
  warranty_months: number;
}

export interface CartLine {
  lineId: string;
  product_id: number;
  barcode: string;
  name: string;
  category: string;
  qty: number;
  unit_price: number | '';
  buying_price: number;
  warranty_months: number;
  max_stock: number;
  serial_number: string;
}

export interface ProductInput {
  barcode: string;
  name: string;
  category: string;
  buying_price: number;
  selling_price: number;
  stock_qty: number;
  warranty_months: number;
}

export interface ProductFilters {
  search?: string;
  category?: string;
}

export interface RestockPayload {
  added_qty: number;
  buying_price?: number;
  selling_price?: number;
}

export interface WarrantyInfo {
  has_warranty: boolean;
  status: WarrantyStatus;
  expiry_date: string | null;
  days_remaining: number;
}

export interface SaleItem {
  id: number;
  sale_id: number;
  product_id: number;
  serial_number: string;
  qty: number;
  unit_price: number;
  buying_price: number;
  warranty_months: number;
  product_name?: string | null;
  barcode?: string | null;
  category?: string | null;
  warranty?: WarrantyInfo;
}

export interface SaleItemInput {
  product_id: number;
  qty: number;
  unit_price?: number;
  serial_number?: string;
  warranty_months?: number;
}

export interface Sale {
  id: number;
  invoice_no: string;
  customer_name: string;
  customer_phone: string;
  total_amount: number;
  discount: number;
  payment_method: PaymentMethod;
  created_at: string;
  subtotal: number;
  cash_received?: number;
  items: SaleItem[];
}

export interface CreateSalePayload {
  customer_name?: string;
  customer_phone?: string;
  discount?: number;
  payment_method: PaymentMethod;
  items: SaleItemInput[];
}

export interface WarrantyLookupItem extends SaleItem {
  invoice_no: string;
  customer_name: string;
  customer_phone: string;
  sold_at: string;
  warranty: WarrantyInfo;
}

export interface SalesSearchParams {
  query?: string;
  limit?: number;
}

export interface SalesSearchResult {
  sales: Sale[];
  warrantyItems: WarrantyLookupItem[];
}

export interface Repair {
  id: number;
  job_no: string;
  customer_name: string;
  customer_phone: string;
  device: string;
  issue: string;
  estimated_cost: number;
  status: RepairStatus;
  created_at: string;
}

export interface RepairInput {
  customer_name: string;
  customer_phone?: string;
  device: string;
  issue: string;
  estimated_cost: number;
  status?: RepairStatus;
}

export interface UpdateRepairInput {
  customer_name?: string;
  customer_phone?: string;
  device?: string;
  issue?: string;
  estimated_cost?: number;
  status?: RepairStatus;
}

export interface RepairFilters {
  search?: string;
  status?: 'All' | RepairStatus;
}

export interface PaymentBreakdownItem {
  payment_method: string;
  count: number;
  amount: number;
}

export interface PeriodMetrics {
  invoice_count: number;
  items_sold: number;
  gross_sales: number;
  total_discount: number;
  net_revenue: number;
  total_cogs: number;
  net_product_profit: number;
  delivered_repair_jobs: number;
  delivered_repair_revenue: number;
  total_combined_earnings: number;
  payment_breakdown: PaymentBreakdownItem[];
}

export interface DailyProfitRow {
  day: string;
  invoice_count: number;
  net_revenue: number;
  total_discount: number;
  total_cogs: number;
  items_sold: number;
  net_profit: number;
}

export interface TopProductRow {
  id: number | null;
  name: string | null;
  barcode: string | null;
  category: string | null;
  qty_sold: number;
  gross_revenue: number;
  gross_profit: number;
}

export interface InventorySummary {
  total_products: number;
  total_units: number;
  low_stock_count: number;
  out_of_stock_count: number;
  stock_cost_value: number;
  stock_retail_value: number;
}

export interface ActiveRepairsCount {
  pending_count: number;
  ready_count: number;
  delivered_count: number;
}

export interface ProfitReportParams {
  date?: string;
  month?: string;
}

export interface ProfitReport {
  selectedDate: string;
  selectedMonth: string;
  daily: PeriodMetrics;
  monthly: PeriodMetrics;
  dailyBreakdown: DailyProfitRow[];
  topProducts: TopProductRow[];
  inventorySummary: InventorySummary;
  activeRepairsCount: ActiveRepairsCount;
}

export interface SystemInfo {
  appName: string;
  appVersion: string;
  userDataPath: string;
  dbPath: string | null;
  journalMode: string;
}

export interface PrintResult {
  printed: boolean;
  reason?: string | null;
}

export interface DeleteResult {
  success: boolean;
}

export interface ScannerStatus {
  running: boolean;
  url: string | null;
  ip: string | null;
  port: number | null;
  connectedClients: number;
}

export interface MobileInventorySavePayload {
  barcode: string;
  name?: string;
  category?: string;
  buying_price: number;
  selling_price: number;
  stock_qty?: number;
  added_qty?: number;
  warranty_months?: number;
}

export interface MobileInventorySaveResult {
  action: 'created' | 'updated';
  product: Product;
}

export type IpcResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export interface ElectronApi {
  // System & Diagnostics
  getSystemInfo: () => Promise<SystemInfo>;
  printReceipt: () => Promise<PrintResult>;

  // Wireless Phone Barcode Scanner
  startScanner: () => Promise<ScannerStatus>;
  stopScanner: () => Promise<ScannerStatus>;
  getScannerStatus: () => Promise<ScannerStatus>;
  onScannerBarcode: (callback: (barcode: string) => void) => () => void;
  onScannerStatus: (callback: (status: ScannerStatus) => void) => () => void;
  onInventoryUpdated: (callback: (result: MobileInventorySaveResult) => void) => () => void;

  // Products / Inventory
  getProducts: (filters?: ProductFilters) => Promise<Product[]>;
  getProductByBarcode: (barcode: string) => Promise<Product | null>;
  createProduct: (product: ProductInput) => Promise<Product>;
  updateProduct: (id: number, product: ProductInput) => Promise<Product>;
  restockProduct: (id: number, payload: RestockPayload) => Promise<Product>;
  deleteProduct: (id: number) => Promise<DeleteResult>;

  // POS Sales & History / Warranty
  createSale: (salePayload: CreateSalePayload) => Promise<Sale>;
  getSaleById: (id: number) => Promise<Sale | null>;
  searchSalesAndWarranty: (params?: SalesSearchParams) => Promise<SalesSearchResult>;

  // Repairs / Job Cards
  getRepairs: (filters?: RepairFilters) => Promise<Repair[]>;
  createRepair: (repair: RepairInput) => Promise<Repair>;
  updateRepair: (id: number, repair: UpdateRepairInput) => Promise<Repair>;
  updateRepairStatus: (id: number, status: RepairStatus) => Promise<Repair>;

  // Profit & Summary Reports
  getProfitReport: (params?: ProfitReportParams) => Promise<ProfitReport>;
}
