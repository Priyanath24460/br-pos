import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type {
  CreateSalePayload,
  ElectronApi,
  IpcResponse,
  MobileInventorySaveResult,
  ProductFilters,
  ProductInput,
  ProfitReportParams,
  RepairFilters,
  RepairInput,
  RepairStatus,
  RestockPayload,
  SalesSearchParams,
  ScannerStatus,
  UpdateRepairInput,
} from '../src/types/pos';

async function invokeSafe<T>(channel: string, ...args: unknown[]): Promise<T> {
  const response = (await ipcRenderer.invoke(channel, ...args)) as IpcResponse<T>;
  if (!response || response.ok === false) {
    throw new Error(
      response && 'error' in response && response.error
        ? response.error
        : 'An unexpected database error occurred.'
    );
  }
  return response.data;
}

const api: ElectronApi = {
  // System & Diagnostics
  getSystemInfo: () => invokeSafe('system:get-info'),
  printReceipt: () => invokeSafe('system:print'),

  // Wireless Phone Barcode Scanner
  startScanner: () => invokeSafe<ScannerStatus>('scanner:start'),
  stopScanner: () => invokeSafe<ScannerStatus>('scanner:stop'),
  getScannerStatus: () => invokeSafe<ScannerStatus>('scanner:get-status'),
  onScannerBarcode: (callback: (barcode: string) => void) => {
    const listener = (_event: IpcRendererEvent, barcode: string) => {
      if (typeof barcode === 'string' && barcode.trim()) {
        callback(barcode.trim());
      }
    };
    ipcRenderer.on('scanner:barcode', listener);
    return () => {
      ipcRenderer.removeListener('scanner:barcode', listener);
    };
  },
  onScannerStatus: (callback: (status: ScannerStatus) => void) => {
    const listener = (_event: IpcRendererEvent, status: ScannerStatus) => {
      if (status && typeof status === 'object') {
        callback(status);
      }
    };
    ipcRenderer.on('scanner:status', listener);
    return () => {
      ipcRenderer.removeListener('scanner:status', listener);
    };
  },
  onInventoryUpdated: (callback: (result: MobileInventorySaveResult) => void) => {
    const listener = (_event: IpcRendererEvent, result: MobileInventorySaveResult) => {
      if (result && typeof result === 'object' && result.product) {
        callback(result);
      }
    };
    ipcRenderer.on('inventory:updated', listener);
    return () => {
      ipcRenderer.removeListener('inventory:updated', listener);
    };
  },

  // Products / Inventory
  getProducts: (filters?: ProductFilters) => invokeSafe('products:list', filters),
  getProductByBarcode: (barcode: string) => invokeSafe('products:get-by-barcode', barcode),
  createProduct: (product: ProductInput) => invokeSafe('products:create', product),
  updateProduct: (id: number, product: ProductInput) => invokeSafe('products:update', id, product),
  restockProduct: (id: number, payload: RestockPayload) =>
    invokeSafe('products:restock', id, payload),
  deleteProduct: (id: number) => invokeSafe('products:delete', id),

  // POS Sales & History / Warranty
  createSale: (salePayload: CreateSalePayload) => invokeSafe('sales:create', salePayload),
  getSaleById: (id: number) => invokeSafe('sales:get-by-id', id),
  searchSalesAndWarranty: (params?: SalesSearchParams) => invokeSafe('sales:search', params),

  // Repairs / Job Cards
  getRepairs: (filters?: RepairFilters) => invokeSafe('repairs:list', filters),
  createRepair: (repair: RepairInput) => invokeSafe('repairs:create', repair),
  updateRepair: (id: number, repair: UpdateRepairInput) =>
    invokeSafe('repairs:update', id, repair),
  updateRepairStatus: (id: number, status: RepairStatus) =>
    invokeSafe('repairs:update-status', id, status),

  // Profit & Summary Reports
  getProfitReport: (params?: ProfitReportParams) => invokeSafe('reports:profit', params),
};

contextBridge.exposeInMainWorld('api', api);
