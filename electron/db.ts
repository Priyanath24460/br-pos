import Database from 'better-sqlite3';
import type {
  ActiveRepairsCount,
  CreateSalePayload,
  DailyProfitRow,
  DeleteResult,
  InventorySummary,
  MobileInventorySavePayload,
  MobileInventorySaveResult,
  PaymentBreakdownItem,
  PeriodMetrics,
  Product,
  ProductInput,
  ProfitReport,
  ProfitReportParams,
  Repair,
  RepairInput,
  RepairStatus,
  Sale,
  SaleItem,
  SalesSearchResult,
  TopProductRow,
  UpdateRepairInput,
  WarrantyInfo,
  WarrantyLookupItem,
} from '../src/types/pos';

let db: Database.Database | null = null;
let currentDbPath: string | null = null;

const VALID_REPAIR_STATUSES: readonly RepairStatus[] = ['Pending', 'Ready', 'Delivered'];

function isRepairStatus(val: unknown): val is RepairStatus {
  return typeof val === 'string' && (VALID_REPAIR_STATUSES as readonly string[]).includes(val);
}

function getDb(): Database.Database {
  if (!db) {
    throw new Error('Database has not been initialized.');
  }
  return db;
}

function formatDateStamp(date: Date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}${mm}${dd}`;
}

export function initDatabase(dbPath: string): Database.Database {
  if (db) return db;

  currentDbPath = dbPath;
  db = new Database(dbPath);

  // Enable WAL mode and foreign key integrity
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');

  db.exec(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      barcode TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Accessories',
      buying_price REAL NOT NULL DEFAULT 0,
      selling_price REAL NOT NULL DEFAULT 0,
      stock_qty INTEGER NOT NULL DEFAULT 0,
      warranty_months INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT UNIQUE NOT NULL,
      customer_name TEXT NOT NULL DEFAULT 'Walk-in Customer',
      customer_phone TEXT NOT NULL DEFAULT '',
      total_amount REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS sale_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      serial_number TEXT NOT NULL DEFAULT '',
      qty INTEGER NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL DEFAULT 0,
      buying_price REAL NOT NULL DEFAULT 0,
      warranty_months INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id)
    );

    CREATE TABLE IF NOT EXISTS repairs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_no TEXT UNIQUE NOT NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL DEFAULT '',
      device TEXT NOT NULL,
      issue TEXT NOT NULL,
      estimated_cost REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'Ready', 'Delivered')),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
    CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
    CREATE INDEX IF NOT EXISTS idx_sales_invoice_no ON sales(invoice_no);
    CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales(created_at);
    CREATE INDEX IF NOT EXISTS idx_sale_items_sale_id ON sale_items(sale_id);
    CREATE INDEX IF NOT EXISTS idx_sale_items_serial ON sale_items(serial_number);
    CREATE INDEX IF NOT EXISTS idx_repairs_job_no ON repairs(job_no);
    CREATE INDEX IF NOT EXISTS idx_repairs_status ON repairs(status);
    CREATE INDEX IF NOT EXISTS idx_repairs_created_at ON repairs(created_at);
  `);

  seedInitialProductsIfEmpty();
  return db;
}

function seedInitialProductsIfEmpty(): void {
  const database = getDb();
  const productCountRow = database
    .prepare('SELECT COUNT(*) AS count FROM products')
    .get() as { count: number };
  const salesCountRow = database
    .prepare('SELECT COUNT(*) AS count FROM sales')
    .get() as { count: number };

  if (productCountRow.count > 0 || salesCountRow.count > 0) return;

  const starterProducts: Array<[string, string, string, number, number, number, number]> = [
    ['890100100001', 'Kingston NV2 1TB PCIe 4.0 NVMe SSD', 'Storage', 48.0, 65.0, 12, 36],
    ['890100100002', 'Corsair Vengeance LPX 16GB DDR4 3200MHz', 'RAM', 29.0, 42.0, 15, 36],
    ['890100100003', 'ASUS Prime B550M-A WiFi II Motherboard', 'Motherboards', 98.0, 129.0, 5, 36],
    ['890100100004', 'AMD Ryzen 5 5600 Desktop Processor', 'Processors', 105.0, 139.0, 6, 36],
    ['890100100005', 'Logitech G102 Lightsync Gaming Mouse', 'Peripherals', 14.5, 24.0, 18, 12],
    ['890100100006', 'Dell 24" FHD IPS 100Hz Monitor (S2425H)', 'Monitors', 102.0, 138.0, 4, 36],
    ['890100100007', 'DeepCool PK650D 650W 80+ Bronze PSU', 'Power Supply', 42.0, 59.0, 3, 60],
    ['890100100008', 'Arctic MX-4 Thermal Paste (4g)', 'Cooling & Maintenance', 3.5, 8.0, 25, 0],
  ];

  const insertStmt = database.prepare(`
    INSERT INTO products (barcode, name, category, buying_price, selling_price, stock_qty, warranty_months)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const seedTx = database.transaction(
    (rows: Array<[string, string, string, number, number, number, number]>) => {
      for (const row of rows) {
        insertStmt.run(...row);
      }
    }
  );

  seedTx(starterProducts);
}

export function getDbInfo(): { path: string | null; journalMode: string } {
  const database = getDb();
  const journalMode = String(database.pragma('journal_mode', { simple: true }));
  return {
    path: currentDbPath,
    journalMode,
  };
}

// ==================== PRODUCTS ====================

export function getAllProducts(search = '', category = ''): Product[] {
  const database = getDb();
  let sql = 'SELECT * FROM products WHERE 1=1';
  const params: string[] = [];

  if (search && search.trim()) {
    const term = `%${search.trim()}%`;
    sql += ' AND (barcode LIKE ? OR name LIKE ? OR category LIKE ?)';
    params.push(term, term, term);
  }

  if (category && category !== 'All') {
    sql += ' AND category = ?';
    params.push(category);
  }

  sql += ' ORDER BY name ASC';
  return database.prepare(sql).all(...params) as Product[];
}

export function getProductByBarcode(barcode: string): Product | null {
  const database = getDb();
  if (!barcode || !String(barcode).trim()) return null;
  const row = database
    .prepare('SELECT * FROM products WHERE LOWER(barcode) = LOWER(?)')
    .get(String(barcode).trim()) as Product | undefined;
  return row ?? null;
}

export function createProduct(data: Partial<ProductInput>): Product {
  const database = getDb();
  const barcode = String(data.barcode ?? '').trim();
  const name = String(data.name ?? '').trim();
  const category = String(data.category ?? 'Accessories').trim() || 'Accessories';
  const buyingPrice = Number(data.buying_price);
  const sellingPrice = Number(data.selling_price);
  const stockQty = Math.trunc(Number(data.stock_qty ?? 0));
  const warrantyMonths = Math.max(0, Math.trunc(Number(data.warranty_months ?? 0)));

  if (!barcode) throw new Error('Product barcode is required.');
  if (!name) throw new Error('Product name is required.');
  if (!Number.isFinite(buyingPrice) || buyingPrice < 0) {
    throw new Error('Buying price must be 0 or greater.');
  }
  if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
    throw new Error('Selling price must be 0 or greater.');
  }
  if (!Number.isFinite(stockQty) || stockQty < 0) {
    throw new Error('Stock quantity must be 0 or greater.');
  }

  const existing = getProductByBarcode(barcode);
  if (existing) {
    throw new Error(`A product with barcode "${barcode}" already exists (${existing.name}).`);
  }

  const info = database
    .prepare(`
      INSERT INTO products (barcode, name, category, buying_price, selling_price, stock_qty, warranty_months)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    .run(barcode, name, category, buyingPrice, sellingPrice, stockQty, warrantyMonths);

  return database
    .prepare('SELECT * FROM products WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as Product;
}

export function updateProduct(id: number, data: Partial<ProductInput>): Product {
  const database = getDb();
  const productId = Number(id);
  const existing = database
    .prepare('SELECT * FROM products WHERE id = ?')
    .get(productId) as Product | undefined;
  if (!existing) throw new Error('Product not found.');

  const barcode = String(data.barcode ?? '').trim();
  const name = String(data.name ?? '').trim();
  const category = String(data.category ?? 'Accessories').trim() || 'Accessories';
  const buyingPrice = Number(data.buying_price);
  const sellingPrice = Number(data.selling_price);
  const stockQty = Math.trunc(Number(data.stock_qty ?? existing.stock_qty));
  const warrantyMonths = Math.max(0, Math.trunc(Number(data.warranty_months ?? 0)));

  if (!barcode) throw new Error('Product barcode is required.');
  if (!name) throw new Error('Product name is required.');
  if (!Number.isFinite(buyingPrice) || buyingPrice < 0) {
    throw new Error('Buying price must be 0 or greater.');
  }
  if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
    throw new Error('Selling price must be 0 or greater.');
  }
  if (!Number.isFinite(stockQty) || stockQty < 0) {
    throw new Error('Stock quantity must be 0 or greater.');
  }

  const duplicate = database
    .prepare('SELECT id, name FROM products WHERE LOWER(barcode) = LOWER(?) AND id != ?')
    .get(barcode, productId) as { id: number; name: string } | undefined;
  if (duplicate) {
    throw new Error(`Barcode "${barcode}" is already assigned to "${duplicate.name}".`);
  }

  database
    .prepare(`
      UPDATE products
      SET barcode = ?, name = ?, category = ?, buying_price = ?, selling_price = ?, stock_qty = ?, warranty_months = ?
      WHERE id = ?
    `)
    .run(barcode, name, category, buyingPrice, sellingPrice, stockQty, warrantyMonths, productId);

  return database.prepare('SELECT * FROM products WHERE id = ?').get(productId) as Product;
}

export function restockProduct(
  id: number,
  addedQty: number,
  newBuyingPrice?: number,
  newSellingPrice?: number
): Product {
  const database = getDb();
  const productId = Number(id);
  const qtyToAdd = Math.trunc(Number(addedQty));

  if (!Number.isFinite(qtyToAdd) || qtyToAdd <= 0) {
    throw new Error('Restock quantity must be at least 1.');
  }

  const restockTx = database.transaction((): Product => {
    const product = database
      .prepare('SELECT * FROM products WHERE id = ?')
      .get(productId) as Product | undefined;
    if (!product) throw new Error('Product not found.');

    const buyingPrice =
      newBuyingPrice !== undefined && newBuyingPrice !== null
        ? Number(newBuyingPrice)
        : product.buying_price;
    const sellingPrice =
      newSellingPrice !== undefined && newSellingPrice !== null
        ? Number(newSellingPrice)
        : product.selling_price;

    if (!Number.isFinite(buyingPrice) || buyingPrice < 0) {
      throw new Error('Buying price must be 0 or greater.');
    }
    if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
      throw new Error('Selling price must be 0 or greater.');
    }

    database
      .prepare(`
        UPDATE products
        SET stock_qty = stock_qty + ?, buying_price = ?, selling_price = ?
        WHERE id = ?
      `)
      .run(qtyToAdd, buyingPrice, sellingPrice, productId);

    return database.prepare('SELECT * FROM products WHERE id = ?').get(productId) as Product;
  });

  return restockTx();
}

export function deleteProduct(id: number): DeleteResult {
  const database = getDb();
  const productId = Number(id);
  const usedCountRow = database
    .prepare('SELECT COUNT(*) AS count FROM sale_items WHERE product_id = ?')
    .get(productId) as { count: number };

  if (usedCountRow.count > 0) {
    throw new Error(
      'Cannot delete this product because it appears in past sales invoices (needed for warranty & profit history). Set stock to 0 instead.'
    );
  }

  const info = database.prepare('DELETE FROM products WHERE id = ?').run(productId);
  if (info.changes === 0) throw new Error('Product not found.');
  return { success: true };
}

export function saveProductFromMobile(
  payload: MobileInventorySavePayload
): MobileInventorySaveResult {
  const database = getDb();
  const barcode = String(payload?.barcode ?? '').trim();
  if (!barcode) {
    throw new Error('Barcode is required.');
  }

  const saveTx = database.transaction((): MobileInventorySaveResult => {
    const existing = getProductByBarcode(barcode);

    if (!existing) {
      const created = createProduct({
        barcode,
        name: String(payload.name ?? '').trim(),
        category: String(payload.category ?? 'Accessories').trim() || 'Accessories',
        buying_price: Number(payload.buying_price),
        selling_price: Number(payload.selling_price),
        stock_qty: Math.trunc(Number(payload.stock_qty ?? 0)),
        warranty_months: Math.max(0, Math.trunc(Number(payload.warranty_months ?? 0))),
      });
      return { action: 'created', product: created };
    }

    const addedQty = Math.trunc(Number(payload.added_qty ?? 0));
    const buyingPrice =
      payload.buying_price !== undefined && payload.buying_price !== null
        ? Number(payload.buying_price)
        : existing.buying_price;
    const sellingPrice =
      payload.selling_price !== undefined && payload.selling_price !== null
        ? Number(payload.selling_price)
        : existing.selling_price;

    if (!Number.isFinite(addedQty) || addedQty < 0) {
      throw new Error('Added stock quantity (+Qty) must be 0 or greater.');
    }
    if (!Number.isFinite(buyingPrice) || buyingPrice < 0) {
      throw new Error('Buying price must be 0 or greater.');
    }
    if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
      throw new Error('Selling price must be 0 or greater.');
    }

    database
      .prepare(`
        UPDATE products
        SET stock_qty = stock_qty + ?, buying_price = ?, selling_price = ?
        WHERE id = ?
      `)
      .run(addedQty, buyingPrice, sellingPrice, existing.id);

    const updated = database
      .prepare('SELECT * FROM products WHERE id = ?')
      .get(existing.id) as Product;

    return { action: 'updated', product: updated };
  });

  return saveTx();
}

// ==================== SALES (ATOMIC TRANSACTION) ====================

interface RawSaleRow {
  id: number;
  invoice_no: string;
  customer_name: string;
  customer_phone: string;
  total_amount: number;
  discount: number;
  payment_method: string;
  created_at: string;
}

function generateNextInvoiceNo(): string {
  const database = getDb();
  const stamp = formatDateStamp(new Date());
  const prefix = `INV-${stamp}-`;
  const last = database
    .prepare('SELECT invoice_no FROM sales WHERE invoice_no LIKE ? ORDER BY id DESC LIMIT 1')
    .get(`${prefix}%`) as { invoice_no: string } | undefined;

  let nextNum = 1;
  if (last?.invoice_no) {
    const parts = last.invoice_no.split('-');
    const parsed = parseInt(parts[parts.length - 1] ?? '', 10);
    if (!Number.isNaN(parsed)) {
      nextNum = parsed + 1;
    }
  }
  return `${prefix}${String(nextNum).padStart(4, '0')}`;
}

export function getSaleById(saleId: number): Sale | null {
  const database = getDb();
  const sale = database
    .prepare('SELECT * FROM sales WHERE id = ?')
    .get(Number(saleId)) as RawSaleRow | undefined;
  if (!sale) return null;

  const items = database
    .prepare(`
      SELECT
        si.*,
        p.name AS product_name,
        p.barcode AS barcode,
        p.category AS category
      FROM sale_items si
      LEFT JOIN products p ON p.id = si.product_id
      WHERE si.sale_id = ?
      ORDER BY si.id ASC
    `)
    .all(Number(saleId)) as SaleItem[];

  const subtotal = items.reduce((acc, item) => acc + item.qty * item.unit_price, 0);
  return {
    ...sale,
    subtotal: Number(subtotal.toFixed(2)),
    items,
  };
}

export function createSale(payload: CreateSalePayload): Sale {
  const database = getDb();
  if (!payload || !Array.isArray(payload.items) || payload.items.length === 0) {
    throw new Error('Cart is empty. Add at least one product before completing the sale.');
  }

  const getProductStmt = database.prepare('SELECT * FROM products WHERE id = ?');
  const deductStockStmt = database.prepare(
    'UPDATE products SET stock_qty = stock_qty - ? WHERE id = ? AND stock_qty >= ?'
  );
  const insertSaleStmt = database.prepare(`
    INSERT INTO sales (invoice_no, customer_name, customer_phone, total_amount, discount, payment_method, created_at)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
  `);
  const insertSaleItemStmt = database.prepare(`
    INSERT INTO sale_items (sale_id, product_id, serial_number, qty, unit_price, buying_price, warranty_months)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  interface PreparedSaleItem {
    product_id: number;
    serial_number: string;
    qty: number;
    unit_price: number;
    buying_price: number;
    warranty_months: number;
  }

  const saveSaleTransaction = database.transaction((saleData: CreateSalePayload): number => {
    const customerName = String(saleData.customer_name ?? '').trim() || 'Walk-in Customer';
    const customerPhone = String(saleData.customer_phone ?? '').trim();
    const paymentMethod = String(saleData.payment_method ?? 'Cash').trim() || 'Cash';
    const discount = Math.max(0, Number(saleData.discount ?? 0));

    if (!Number.isFinite(discount)) {
      throw new Error('Invalid discount value.');
    }

    const preparedItems: PreparedSaleItem[] = [];
    let subtotal = 0;

    for (const rawItem of saleData.items) {
      const productId = Number(rawItem.product_id);
      const qty = Math.trunc(Number(rawItem.qty));
      const serialNumber = String(rawItem.serial_number ?? '').trim();

      if (!Number.isFinite(qty) || qty <= 0) {
        throw new Error('Each item quantity must be at least 1.');
      }

      const product = getProductStmt.get(productId) as Product | undefined;
      if (!product) {
        throw new Error(`Product (ID: ${productId}) no longer exists.`);
      }

      if (product.stock_qty < qty) {
        throw new Error(
          `Insufficient stock for "${product.name}". Available: ${product.stock_qty}, Requested: ${qty}.`
        );
      }

      const unitPrice =
        rawItem.unit_price !== undefined && rawItem.unit_price !== null
          ? Number(rawItem.unit_price)
          : product.selling_price;

      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new Error(`Invalid unit price for "${product.name}".`);
      }

      const deductResult = deductStockStmt.run(qty, productId, qty);
      if (deductResult.changes !== 1) {
        throw new Error(`Failed to deduct stock for "${product.name}". Insufficient stock.`);
      }

      const warrantyMonths =
        rawItem.warranty_months !== undefined && rawItem.warranty_months !== null
          ? Math.max(0, Math.trunc(Number(rawItem.warranty_months)))
          : product.warranty_months;

      subtotal += qty * unitPrice;

      preparedItems.push({
        product_id: productId,
        serial_number: serialNumber,
        qty,
        unit_price: Number(unitPrice.toFixed(2)),
        buying_price: Number(product.buying_price),
        warranty_months: warrantyMonths,
      });
    }

    subtotal = Number(subtotal.toFixed(2));
    if (discount > subtotal) {
      throw new Error(
        `Discount (${discount.toFixed(2)}) cannot exceed subtotal (${subtotal.toFixed(2)}).`
      );
    }

    const totalAmount = Number(Math.max(0, subtotal - discount).toFixed(2));
    const invoiceNo = generateNextInvoiceNo();

    const saleResult = insertSaleStmt.run(
      invoiceNo,
      customerName,
      customerPhone,
      totalAmount,
      Number(discount.toFixed(2)),
      paymentMethod
    );

    const saleId = Number(saleResult.lastInsertRowid);

    for (const item of preparedItems) {
      insertSaleItemStmt.run(
        saleId,
        item.product_id,
        item.serial_number,
        item.qty,
        item.unit_price,
        item.buying_price,
        item.warranty_months
      );
    }

    return saleId;
  });

  const newSaleId = saveSaleTransaction(payload);
  const saved = getSaleById(newSaleId);
  if (!saved) {
    throw new Error('Failed to retrieve saved sale invoice.');
  }
  return saved;
}

// ==================== SALES HISTORY & WARRANTY SEARCH ====================

function computeWarrantyDetails(createdAtStr: string, warrantyMonths: number): WarrantyInfo {
  const months = Number(warrantyMonths || 0);
  if (months <= 0) {
    return {
      has_warranty: false,
      status: 'No Warranty',
      expiry_date: null,
      days_remaining: 0,
    };
  }

  const purchaseDate = new Date(String(createdAtStr).replace(' ', 'T'));
  if (Number.isNaN(purchaseDate.getTime())) {
    return {
      has_warranty: false,
      status: 'Unknown',
      expiry_date: null,
      days_remaining: 0,
    };
  }

  const expiry = new Date(purchaseDate);
  expiry.setMonth(expiry.getMonth() + months);

  const now = new Date();
  const diffMs = expiry.getTime() - now.getTime();
  const daysRemaining = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  const expiryIso = expiry.toISOString().slice(0, 10);

  return {
    has_warranty: true,
    status: diffMs >= 0 ? 'Active' : 'Expired',
    expiry_date: expiryIso,
    days_remaining: daysRemaining,
  };
}

export function searchSalesAndWarranty(query = '', limit = 100): SalesSearchResult {
  const database = getDb();
  const trimmed = String(query ?? '').trim();
  const safeLimit = Math.min(Math.max(1, Number(limit) || 100), 500);

  let salesRows: RawSaleRow[] = [];
  if (!trimmed) {
    salesRows = database
      .prepare('SELECT * FROM sales ORDER BY id DESC LIMIT ?')
      .all(safeLimit) as RawSaleRow[];
  } else {
    const term = `%${trimmed}%`;
    salesRows = database
      .prepare(`
        SELECT DISTINCT s.*
        FROM sales s
        LEFT JOIN sale_items si ON si.sale_id = s.id
        LEFT JOIN products p ON p.id = si.product_id
        WHERE s.invoice_no LIKE ?
           OR si.serial_number LIKE ?
           OR s.customer_name LIKE ?
           OR s.customer_phone LIKE ?
           OR p.name LIKE ?
        ORDER BY s.id DESC
        LIMIT ?
      `)
      .all(term, term, term, term, term, safeLimit) as RawSaleRow[];
  }

  const itemsStmt = database.prepare(`
    SELECT
      si.*,
      p.name AS product_name,
      p.barcode AS barcode
    FROM sale_items si
    LEFT JOIN products p ON p.id = si.product_id
    WHERE si.sale_id = ?
    ORDER BY si.id ASC
  `);

  const sales: Sale[] = salesRows.map((sale) => {
    const rawItems = itemsStmt.all(sale.id) as SaleItem[];
    const items: SaleItem[] = rawItems.map((item) => ({
      ...item,
      warranty: computeWarrantyDetails(sale.created_at, item.warranty_months),
    }));
    const subtotal = items.reduce((sum, i) => sum + i.qty * i.unit_price, 0);
    return {
      ...sale,
      subtotal: Number(subtotal.toFixed(2)),
      items,
    };
  });

  // Direct item-level warranty lookup matches when searching by serial number or invoice number
  let warrantyItems: WarrantyLookupItem[] = [];
  if (trimmed) {
    const term = `%${trimmed}%`;
    type RawMatchedWarrantyRow = Omit<WarrantyLookupItem, 'warranty'>;
    const matchedItems = database
      .prepare(`
        SELECT
          si.*,
          p.name AS product_name,
          p.barcode AS barcode,
          s.invoice_no,
          s.customer_name,
          s.customer_phone,
          s.created_at AS sold_at
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        LEFT JOIN products p ON p.id = si.product_id
        WHERE (si.serial_number != '' AND si.serial_number LIKE ?)
           OR s.invoice_no LIKE ?
        ORDER BY s.id DESC, si.id ASC
        LIMIT 100
      `)
      .all(term, term) as RawMatchedWarrantyRow[];

    warrantyItems = matchedItems.map((item) => ({
      ...item,
      warranty: computeWarrantyDetails(item.sold_at, item.warranty_months),
    }));
  }

  return {
    sales,
    warrantyItems,
  };
}

// ==================== REPAIRS / JOB CARDS ====================

function generateNextJobNo(): string {
  const database = getDb();
  const stamp = formatDateStamp(new Date());
  const prefix = `JOB-${stamp}-`;
  const last = database
    .prepare('SELECT job_no FROM repairs WHERE job_no LIKE ? ORDER BY id DESC LIMIT 1')
    .get(`${prefix}%`) as { job_no: string } | undefined;

  let nextNum = 1;
  if (last?.job_no) {
    const parts = last.job_no.split('-');
    const parsed = parseInt(parts[parts.length - 1] ?? '', 10);
    if (!Number.isNaN(parsed)) {
      nextNum = parsed + 1;
    }
  }
  return `${prefix}${String(nextNum).padStart(4, '0')}`;
}

export function getRepairs(search = '', status: 'All' | RepairStatus = 'All'): Repair[] {
  const database = getDb();
  let sql = 'SELECT * FROM repairs WHERE 1=1';
  const params: string[] = [];

  if (status && status !== 'All') {
    sql += ' AND status = ?';
    params.push(status);
  }

  if (search && search.trim()) {
    const term = `%${search.trim()}%`;
    sql +=
      ' AND (job_no LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ? OR device LIKE ? OR issue LIKE ?)';
    params.push(term, term, term, term, term);
  }

  sql += ' ORDER BY id DESC';
  return database.prepare(sql).all(...params) as Repair[];
}

export function createRepair(data: Partial<RepairInput>): Repair {
  const database = getDb();
  const customerName = String(data.customer_name ?? '').trim();
  const customerPhone = String(data.customer_phone ?? '').trim();
  const device = String(data.device ?? '').trim();
  const issue = String(data.issue ?? '').trim();
  const estimatedCost = Math.max(0, Number(data.estimated_cost ?? 0));
  const status: RepairStatus = isRepairStatus(data.status) ? data.status : 'Pending';

  if (!customerName) throw new Error('Customer name is required.');
  if (!device) throw new Error('Device model/description is required.');
  if (!issue) throw new Error('Reported issue description is required.');
  if (!Number.isFinite(estimatedCost)) throw new Error('Estimated cost must be a valid number.');

  const jobNo = generateNextJobNo();

  const info = database
    .prepare(`
      INSERT INTO repairs (job_no, customer_name, customer_phone, device, issue, estimated_cost, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
    `)
    .run(
      jobNo,
      customerName,
      customerPhone,
      device,
      issue,
      Number(estimatedCost.toFixed(2)),
      status
    );

  return database
    .prepare('SELECT * FROM repairs WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as Repair;
}

export function updateRepair(id: number, data: UpdateRepairInput): Repair {
  const database = getDb();
  const repairId = Number(id);
  const existing = database
    .prepare('SELECT * FROM repairs WHERE id = ?')
    .get(repairId) as Repair | undefined;
  if (!existing) throw new Error('Repair job card not found.');

  const customerName =
    data.customer_name !== undefined ? String(data.customer_name).trim() : existing.customer_name;
  const customerPhone =
    data.customer_phone !== undefined
      ? String(data.customer_phone).trim()
      : existing.customer_phone;
  const device = data.device !== undefined ? String(data.device).trim() : existing.device;
  const issue = data.issue !== undefined ? String(data.issue).trim() : existing.issue;
  const estimatedCost =
    data.estimated_cost !== undefined ? Number(data.estimated_cost) : existing.estimated_cost;
  const status = data.status !== undefined ? data.status : existing.status;

  if (!customerName) throw new Error('Customer name is required.');
  if (!device) throw new Error('Device is required.');
  if (!issue) throw new Error('Issue description is required.');
  if (!Number.isFinite(estimatedCost) || estimatedCost < 0) {
    throw new Error('Estimated cost must be 0 or greater.');
  }
  if (!isRepairStatus(status)) {
    throw new Error('Invalid status. Must be Pending, Ready, or Delivered.');
  }

  database
    .prepare(`
      UPDATE repairs
      SET customer_name = ?, customer_phone = ?, device = ?, issue = ?, estimated_cost = ?, status = ?
      WHERE id = ?
    `)
    .run(
      customerName,
      customerPhone,
      device,
      issue,
      Number(estimatedCost.toFixed(2)),
      status,
      repairId
    );

  return database.prepare('SELECT * FROM repairs WHERE id = ?').get(repairId) as Repair;
}

export function updateRepairStatus(id: number, status: RepairStatus): Repair {
  const database = getDb();
  if (!isRepairStatus(status)) {
    throw new Error('Invalid status. Must be Pending, Ready, or Delivered.');
  }
  const repairId = Number(id);
  const info = database.prepare('UPDATE repairs SET status = ? WHERE id = ?').run(status, repairId);
  if (info.changes === 0) throw new Error('Repair job not found.');
  return database.prepare('SELECT * FROM repairs WHERE id = ?').get(repairId) as Repair;
}

// ==================== PROFIT & SUMMARY REPORTS ====================

function getPeriodMetrics(datePrefix: string): PeriodMetrics {
  const database = getDb();

  // Query invoice-level totals separately from item-level COGS to avoid join row multiplication
  const salesAgg = database
    .prepare(`
      SELECT
        COUNT(*) AS invoice_count,
        COALESCE(SUM(total_amount), 0) AS net_revenue,
        COALESCE(SUM(discount), 0) AS total_discount
      FROM sales
      WHERE substr(created_at, 1, ?) = ?
    `)
    .get(datePrefix.length, datePrefix) as {
    invoice_count: number;
    net_revenue: number;
    total_discount: number;
  };

  const itemsAgg = database
    .prepare(`
      SELECT
        COALESCE(SUM(si.qty), 0) AS items_sold,
        COALESCE(SUM(si.qty * si.unit_price), 0) AS gross_sales,
        COALESCE(SUM(si.qty * si.buying_price), 0) AS total_cogs
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      WHERE substr(s.created_at, 1, ?) = ?
    `)
    .get(datePrefix.length, datePrefix) as {
    items_sold: number;
    gross_sales: number;
    total_cogs: number;
  };

  const paymentBreakdown = database
    .prepare(`
      SELECT
        payment_method,
        COUNT(*) AS count,
        COALESCE(SUM(total_amount), 0) AS amount
      FROM sales
      WHERE substr(created_at, 1, ?) = ?
      GROUP BY payment_method
      ORDER BY amount DESC
    `)
    .all(datePrefix.length, datePrefix) as PaymentBreakdownItem[];

  const repairsAgg = database
    .prepare(`
      SELECT
        COUNT(*) AS total_jobs,
        COALESCE(SUM(CASE WHEN status = 'Delivered' THEN 1 ELSE 0 END), 0) AS delivered_jobs,
        COALESCE(SUM(CASE WHEN status = 'Delivered' THEN estimated_cost ELSE 0 END), 0) AS delivered_revenue
      FROM repairs
      WHERE substr(created_at, 1, ?) = ?
    `)
    .get(datePrefix.length, datePrefix) as {
    total_jobs: number;
    delivered_jobs: number;
    delivered_revenue: number;
  };

  const netProductProfit = Number((salesAgg.net_revenue - itemsAgg.total_cogs).toFixed(2));
  const repairRevenue = Number((repairsAgg.delivered_revenue || 0).toFixed(2));

  return {
    invoice_count: salesAgg.invoice_count,
    items_sold: itemsAgg.items_sold,
    gross_sales: Number(itemsAgg.gross_sales.toFixed(2)),
    total_discount: Number(salesAgg.total_discount.toFixed(2)),
    net_revenue: Number(salesAgg.net_revenue.toFixed(2)),
    total_cogs: Number(itemsAgg.total_cogs.toFixed(2)),
    net_product_profit: netProductProfit,
    delivered_repair_jobs: repairsAgg.delivered_jobs,
    delivered_repair_revenue: repairRevenue,
    total_combined_earnings: Number((netProductProfit + repairRevenue).toFixed(2)),
    payment_breakdown: paymentBreakdown,
  };
}

export function getProfitReport({ date, month }: ProfitReportParams = {}): ProfitReport {
  const database = getDb();
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');

  const targetDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : `${yyyy}-${mm}-${dd}`;
  const targetMonth = month && /^\d{4}-\d{2}$/.test(month) ? month : `${yyyy}-${mm}`;

  const daily = getPeriodMetrics(targetDate);
  const monthly = getPeriodMetrics(targetMonth);

  const dailySalesMap = new Map<string, DailyProfitRow>();

  const salesByDay = database
    .prepare(`
      SELECT
        substr(created_at, 1, 10) AS day,
        COUNT(*) AS invoice_count,
        COALESCE(SUM(total_amount), 0) AS net_revenue,
        COALESCE(SUM(discount), 0) AS total_discount
      FROM sales
      WHERE substr(created_at, 1, 7) = ?
      GROUP BY substr(created_at, 1, 10)
      ORDER BY day DESC
    `)
    .all(targetMonth) as Array<{
    day: string;
    invoice_count: number;
    net_revenue: number;
    total_discount: number;
  }>;

  for (const row of salesByDay) {
    dailySalesMap.set(row.day, {
      day: row.day,
      invoice_count: row.invoice_count,
      net_revenue: Number(row.net_revenue.toFixed(2)),
      total_discount: Number(row.total_discount.toFixed(2)),
      total_cogs: 0,
      items_sold: 0,
      net_profit: 0,
    });
  }

  const cogsByDay = database
    .prepare(`
      SELECT
        substr(s.created_at, 1, 10) AS day,
        COALESCE(SUM(si.qty), 0) AS items_sold,
        COALESCE(SUM(si.qty * si.buying_price), 0) AS total_cogs
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      WHERE substr(s.created_at, 1, 7) = ?
      GROUP BY substr(s.created_at, 1, 10)
    `)
    .all(targetMonth) as Array<{
    day: string;
    items_sold: number;
    total_cogs: number;
  }>;

  for (const row of cogsByDay) {
    const entry = dailySalesMap.get(row.day);
    if (entry) {
      entry.items_sold = row.items_sold;
      entry.total_cogs = Number(row.total_cogs.toFixed(2));
      entry.net_profit = Number((entry.net_revenue - entry.total_cogs).toFixed(2));
    }
  }

  const topProducts = database
    .prepare(`
      SELECT
        p.id,
        p.name,
        p.barcode,
        p.category,
        COALESCE(SUM(si.qty), 0) AS qty_sold,
        COALESCE(SUM(si.qty * si.unit_price), 0) AS gross_revenue,
        COALESCE(SUM(si.qty * (si.unit_price - si.buying_price)), 0) AS gross_profit
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      LEFT JOIN products p ON p.id = si.product_id
      WHERE substr(s.created_at, 1, 7) = ?
      GROUP BY si.product_id
      ORDER BY gross_profit DESC, qty_sold DESC
      LIMIT 10
    `)
    .all(targetMonth) as TopProductRow[];

  const inventorySummary = database
    .prepare(`
      SELECT
        COUNT(*) AS total_products,
        COALESCE(SUM(stock_qty), 0) AS total_units,
        COALESCE(SUM(CASE WHEN stock_qty <= 5 THEN 1 ELSE 0 END), 0) AS low_stock_count,
        COALESCE(SUM(CASE WHEN stock_qty = 0 THEN 1 ELSE 0 END), 0) AS out_of_stock_count,
        COALESCE(SUM(stock_qty * buying_price), 0) AS stock_cost_value,
        COALESCE(SUM(stock_qty * selling_price), 0) AS stock_retail_value
      FROM products
    `)
    .get() as InventorySummary;

  const activeRepairsCount = database
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END), 0) AS pending_count,
        COALESCE(SUM(CASE WHEN status = 'Ready' THEN 1 ELSE 0 END), 0) AS ready_count,
        COALESCE(SUM(CASE WHEN status = 'Delivered' THEN 1 ELSE 0 END), 0) AS delivered_count
      FROM repairs
    `)
    .get() as ActiveRepairsCount;

  return {
    selectedDate: targetDate,
    selectedMonth: targetMonth,
    daily,
    monthly,
    dailyBreakdown: Array.from(dailySalesMap.values()),
    topProducts,
    inventorySummary,
    activeRepairsCount,
  };
}

export function closeDatabase(): void {
  if (db) {
    db.close();
    db = null;
  }
}
