# BR Computer Shop POS

Offline-first Single-Owner Computer Shop Point-of-Sale & Service Desk desktop application built with **Electron**, **React (Vite)**, **TypeScript**, **Tailwind CSS**, and **better-sqlite3**.

## Features

- **100% Offline SQLite Database (WAL Mode)**: Stored automatically in `app.getPath('userData')/computer-shop-pos.db` with Write-Ahead Logging (`WAL`) and foreign keys enabled.
- **Atomic POS Billing (`F1`)**:
  - Hardware barcode scanner `Enter` key support for rapid checkout.
  - Optional per-unit **Serial Number (S/N)** tracking with 1-click multi-quantity row splitting.
  - Discount support, live **Balance / Change Calculator**, and thermal/A4 **Save & Print** invoice receipts.
  - Wrapped in a `better-sqlite3` transaction so stock deduction and invoice saving succeed or roll back together.
- **Inventory Control (`F2`)**:
  - Add & edit products with barcode auto-generator, buying/selling prices, stock quantity, and warranty duration (months).
  - Quick **`+Stock`** restock action and automatic **Low Stock / Out of Stock** badges.
- **Repairs / Service Job Cards (`F3`)**:
  - Create numbered repair job cards (`JOB-YYYYMMDD-XXXX`), print customer pickup slips, and update status (`Pending` → `Ready` → `Delivered`).
- **Sales History & Warranty Search (`F4`)**:
  - Instant search by **Invoice Number** or **Serial Number** with automatic warranty expiration and remaining days calculation.
- **Daily & Monthly Profit Reports (`F5`)**:
  - Real-time sales revenue, COGS, discounts, net product profit, payment channel breakdown, delivered repair revenue, top profitable products, and day-by-day monthly ledger.

## Development & Packaging Commands

```powershell
# Install dependencies (automatically rebuilds better-sqlite3 for Electron)
npm install

# Compile Electron TS + start Vite dev server + launch Electron desktop app
npm start

# Type-check both React (tsconfig.json) and Electron (tsconfig.electron.json)
npm run typecheck

# Compile Electron TS (dist-electron/) and Vite production bundle (dist/)
npm run build

# Build Windows NSIS .exe installer (outputs to ./release)
npm run dist:win
```
