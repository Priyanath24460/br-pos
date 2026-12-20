import { app, BrowserWindow, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import * as dbService from './db';
import * as scannerServer from './scannerServer';
import type {
  CreateSalePayload,
  IpcResponse,
  PrintResult,
  ProductFilters,
  ProductInput,
  ProfitReportParams,
  RepairFilters,
  RepairInput,
  RepairStatus,
  RestockPayload,
  SalesSearchParams,
  ScannerStatus,
  SystemInfo,
  UpdateRepairInput,
} from '../src/types/pos';

let mainWindow: BrowserWindow | null = null;

function registerSafeHandler<TArgs extends unknown[], TResult>(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: TArgs) => TResult | Promise<TResult>
): void {
  ipcMain.handle(
    channel,
    async (event: IpcMainInvokeEvent, ...rawArgs: unknown[]): Promise<IpcResponse<TResult>> => {
      try {
        const data = await handler(event, ...(rawArgs as TArgs));
        return { ok: true, data };
      } catch (error) {
        console.error(`[IPC Error] ${channel}:`, error);
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }
  );
}

function setupIpcHandlers(): void {
  registerSafeHandler<[], SystemInfo>('system:get-info', () => {
    const dbInfo = dbService.getDbInfo();
    return {
      appName: app.getName(),
      appVersion: app.getVersion(),
      userDataPath: app.getPath('userData'),
      dbPath: dbInfo.path,
      journalMode: dbInfo.journalMode,
    };
  });

  registerSafeHandler<[], PrintResult>('system:print', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return { printed: false };

    return new Promise<PrintResult>((resolve) => {
      win.webContents.print(
        {
          silent: false,
          printBackground: true,
        },
        (success, failureReason) => {
          resolve({ printed: success, reason: failureReason || null });
        }
      );
    });
  });

  // On-Demand Wireless Phone Camera Barcode Scanner (NOT started on app launch)
  registerSafeHandler<[], ScannerStatus>('scanner:start', async () => {
    return scannerServer.startScannerServer({
      certCacheDir: app.getPath('userData'),
      onBarcode: (barcode) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('scanner:barcode', barcode);
        }
      },
      onStatusChange: (status) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('scanner:status', status);
        }
      },
      onInventoryLookup: (barcode) => {
        return dbService.getProductByBarcode(barcode);
      },
      onInventorySave: (payload) => {
        const result = dbService.saveProductFromMobile(payload);
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('inventory:updated', result);
        }
        return result;
      },
    });
  });

  registerSafeHandler<[], ScannerStatus>('scanner:stop', async () => {
    return scannerServer.stopScannerServer();
  });

  registerSafeHandler<[], ScannerStatus>('scanner:get-status', () => {
    return scannerServer.getScannerStatus();
  });

  // Products
  registerSafeHandler<[ProductFilters?], ReturnType<typeof dbService.getAllProducts>>(
    'products:list',
    (_e, filters = {}) => {
      return dbService.getAllProducts(filters.search ?? '', filters.category ?? 'All');
    }
  );

  registerSafeHandler<[string], ReturnType<typeof dbService.getProductByBarcode>>(
    'products:get-by-barcode',
    (_e, barcode) => {
      return dbService.getProductByBarcode(barcode);
    }
  );

  registerSafeHandler<[ProductInput], ReturnType<typeof dbService.createProduct>>(
    'products:create',
    (_e, productData) => {
      return dbService.createProduct(productData ?? {});
    }
  );

  registerSafeHandler<[number, ProductInput], ReturnType<typeof dbService.updateProduct>>(
    'products:update',
    (_e, id, productData) => {
      return dbService.updateProduct(id, productData ?? {});
    }
  );

  registerSafeHandler<[number, RestockPayload], ReturnType<typeof dbService.restockProduct>>(
    'products:restock',
    (_e, id, payload) => {
      return dbService.restockProduct(
        id,
        payload.added_qty,
        payload.buying_price,
        payload.selling_price
      );
    }
  );

  registerSafeHandler<[number], ReturnType<typeof dbService.deleteProduct>>(
    'products:delete',
    (_e, id) => {
      return dbService.deleteProduct(id);
    }
  );

  // Sales & Warranty
  registerSafeHandler<[CreateSalePayload], ReturnType<typeof dbService.createSale>>(
    'sales:create',
    (_e, salePayload) => {
      return dbService.createSale(salePayload);
    }
  );

  registerSafeHandler<[number], ReturnType<typeof dbService.getSaleById>>(
    'sales:get-by-id',
    (_e, id) => {
      return dbService.getSaleById(id);
    }
  );

  registerSafeHandler<[SalesSearchParams?], ReturnType<typeof dbService.searchSalesAndWarranty>>(
    'sales:search',
    (_e, params = {}) => {
      return dbService.searchSalesAndWarranty(params.query ?? '', params.limit ?? 100);
    }
  );

  // Repairs / Job Cards
  registerSafeHandler<[RepairFilters?], ReturnType<typeof dbService.getRepairs>>(
    'repairs:list',
    (_e, filters = {}) => {
      return dbService.getRepairs(filters.search ?? '', filters.status ?? 'All');
    }
  );

  registerSafeHandler<[RepairInput], ReturnType<typeof dbService.createRepair>>(
    'repairs:create',
    (_e, repairData) => {
      return dbService.createRepair(repairData ?? {});
    }
  );

  registerSafeHandler<[number, UpdateRepairInput], ReturnType<typeof dbService.updateRepair>>(
    'repairs:update',
    (_e, id, repairData) => {
      return dbService.updateRepair(id, repairData ?? {});
    }
  );

  registerSafeHandler<[number, RepairStatus], ReturnType<typeof dbService.updateRepairStatus>>(
    'repairs:update-status',
    (_e, id, status) => {
      return dbService.updateRepairStatus(id, status);
    }
  );

  // Summary & Profit Report
  registerSafeHandler<[ProfitReportParams?], ReturnType<typeof dbService.getProfitReport>>(
    'reports:profit',
    (_e, params = {}) => {
      return dbService.getProfitReport(params);
    }
  );
}

function createMainWindow(): void {
  const iconCandidate = path.join(app.getAppPath(), 'build', 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 1100,
    minHeight: 700,
    title: 'BR Computer POS',
    icon: fs.existsSync(iconCandidate) ? iconCandidate : undefined,
    backgroundColor: '#18181b',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const isDev = process.env.NODE_ENV === 'development' && !app.isPackaged;
  if (isDev) {
    void mainWindow.loadURL('http://localhost:5173');
  } else {
    void mainWindow.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  void app.whenReady().then(() => {
    // Store SQLite DB in userData (%APPDATA%\BR Computer POS) so app updates never overwrite shop data
    const userDataDir = app.getPath('userData');
    fs.mkdirSync(userDataDir, { recursive: true });
    const dbPath = path.join(userDataDir, 'computer-shop-pos.db');
    dbService.initDatabase(dbPath);
    setupIpcHandlers();
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  void scannerServer.stopScannerServer();
  dbService.closeDatabase();
});
