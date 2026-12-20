import https from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { generate as generateSelfSigned } from 'selfsigned';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  MobileInventorySavePayload,
  MobileInventorySaveResult,
  Product,
  ScannerStatus,
} from '../src/types/pos';

export interface StartScannerOptions {
  certCacheDir?: string;
  port?: number;
  onBarcode: (barcode: string) => void;
  onStatusChange: (status: ScannerStatus) => void;
  onInventoryLookup?: (barcode: string) => Product | null;
  onInventorySave?: (payload: MobileInventorySavePayload) => MobileInventorySaveResult;
}

interface TlsCredentials {
  ip: string;
  key: string;
  cert: string;
}

const SCANNER_HTTPS_PORT = 4545;

let httpsServer: https.Server | null = null;
let wss: WebSocketServer | null = null;
const openSockets = new Set<Socket>();

let currentIp: string | null = null;
let currentPort: number | null = null;
let currentUrl: string | null = null;
let callbacks: StartScannerOptions | null = null;
let cachedHtml5QrcodeScript: string | null = null;
let memoryCertCache: TlsCredentials | null = null;

function detectLocalWifiIp(): string {
  const interfaces = os.networkInterfaces();
  const candidates: Array<{ ip: string; score: number }> = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    const lowerName = name.toLowerCase();
    const isVirtual =
      lowerName.includes('vethernet') ||
      lowerName.includes('wsl') ||
      lowerName.includes('virtual') ||
      lowerName.includes('vmware') ||
      lowerName.includes('vbox') ||
      lowerName.includes('docker') ||
      lowerName.includes('loopback');

    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;

      let score = isVirtual ? 1 : 10;
      if (
        lowerName.includes('wi-fi') ||
        lowerName.includes('wifi') ||
        lowerName.includes('wlan') ||
        lowerName.includes('wireless')
      ) {
        score += 20;
      } else if (lowerName.includes('ethernet') || lowerName.includes('eth')) {
        score += 10;
      }

      if (addr.address.startsWith('192.168.')) {
        score += 15;
      } else if (addr.address.startsWith('10.')) {
        score += 10;
      } else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(addr.address)) {
        score += 8;
      }

      candidates.push({ ip: addr.address, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.ip ?? '127.0.0.1';
}

async function getOrCreateTlsCredentials(
  localIp: string,
  certCacheDir?: string
): Promise<TlsCredentials> {
  if (memoryCertCache && memoryCertCache.ip === localIp) {
    return memoryCertCache;
  }

  const diskPath = certCacheDir ? path.join(certCacheDir, 'scanner-https-cert.json') : null;
  if (diskPath && fs.existsSync(diskPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(diskPath, 'utf8')) as Partial<TlsCredentials>;
      if (parsed.ip === localIp && parsed.key && parsed.cert) {
        memoryCertCache = { ip: parsed.ip, key: parsed.key, cert: parsed.cert };
        return memoryCertCache;
      }
    } catch {
      // Regenerate certificate if cache file is unreadable
    }
  }

  const altNames: Array<{ type: 2; value: string } | { type: 7; ip: string }> = [
    { type: 2, value: 'localhost' },
    { type: 7, ip: '127.0.0.1' },
  ];
  if (localIp !== '127.0.0.1') {
    altNames.push({ type: 7, ip: localIp });
  }

  const notAfterDate = new Date();
  notAfterDate.setFullYear(notAfterDate.getFullYear() + 2);

  const pems = await generateSelfSigned(
    [
      { name: 'commonName', value: localIp },
      { name: 'organizationName', value: 'BR Computer POS Local Scanner' },
    ],
    {
      keySize: 2048,
      algorithm: 'sha256',
      notAfterDate,
      extensions: [
        { name: 'basicConstraints', cA: false },
        { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
        { name: 'extKeyUsage', serverAuth: true },
        { name: 'subjectAltName', altNames },
      ],
    }
  );

  const creds: TlsCredentials = {
    ip: localIp,
    key: pems.private,
    cert: pems.cert,
  };

  memoryCertCache = creds;

  if (diskPath) {
    try {
      fs.mkdirSync(path.dirname(diskPath), { recursive: true });
      fs.writeFileSync(diskPath, JSON.stringify(creds), 'utf8');
    } catch {
      // Non-fatal if cache directory isn't writable
    }
  }

  return creds;
}

function getHtml5QrcodeScript(): string {
  if (cachedHtml5QrcodeScript) return cachedHtml5QrcodeScript;
  const scriptPath = require.resolve('html5-qrcode/html5-qrcode.min.js');
  cachedHtml5QrcodeScript = fs.readFileSync(scriptPath, 'utf8');
  return cachedHtml5QrcodeScript;
}

function getConnectedClientCount(): number {
  if (!wss) return 0;
  let count = 0;
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      count += 1;
    }
  }
  return count;
}

export function getScannerStatus(): ScannerStatus {
  const running = Boolean(httpsServer && wss && currentPort);
  return {
    running,
    url: running ? currentUrl : null,
    ip: running ? currentIp : null,
    port: running ? currentPort : null,
    connectedClients: running ? getConnectedClientCount() : 0,
  };
}

function emitStatusChange(): void {
  if (callbacks) {
    callbacks.onStatusChange(getScannerStatus());
  }
}

function buildMobileScannerHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
  <title>BR POS • Wireless Scanner</title>
  <script src="/vendor/html5-qrcode.min.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #18181b;
      color: #f4f4f5;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      padding: 14px 14px 108px;
      gap: 11px;
    }

    /* Top Brand / Connection Strip (Mode Selection Screen) */
    .brand-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      background: #27272a;
      border: 1px solid #3f3f46;
      padding: 12px 14px;
      border-radius: 13px;
    }
    .title { font-size: 15px; font-weight: 700; color: #f4f4f5; }
    .subtitle { font-size: 11px; color: #a1a1aa; margin-top: 2px; }
    .badge {
      font-size: 11px;
      font-weight: 600;
      padding: 4px 10px;
      border-radius: 999px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .badge.connected { background: rgba(16, 185, 129, 0.16); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.35); }
    .badge.disconnected { background: rgba(244, 63, 94, 0.16); color: #fda4af; border: 1px solid rgba(244, 63, 94, 0.35); }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }

    /* ==================== MODE SELECTION SCREEN ==================== */
    #mode-selection-screen {
      display: flex;
      flex-direction: column;
      gap: 14px;
      flex: 1;
    }
    .select-heading { padding: 6px 2px 2px; }
    .select-heading h1 {
      font-size: 18px;
      font-weight: 700;
      color: #f4f4f5;
      letter-spacing: -0.01em;
    }
    .select-heading p {
      font-size: 12px;
      color: #a1a1aa;
      margin-top: 4px;
      line-height: 1.45;
    }
    .mode-cards { display: flex; flex-direction: column; gap: 12px; }
    .mode-card {
      width: 100%;
      text-align: left;
      padding: 18px 16px;
      border-radius: 16px;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 10px;
      transition: transform 0.12s ease, background 0.15s ease, border-color 0.15s ease;
      -webkit-tap-highlight-color: transparent;
    }
    .mode-card:active { transform: scale(0.985); }
    .mode-card.billing-card {
      background: linear-gradient(145deg, rgba(37, 99, 235, 0.18), rgba(39, 39, 42, 0.92));
      border: 1.5px solid rgba(59, 130, 246, 0.5);
    }
    .mode-card.inventory-card {
      background: linear-gradient(145deg, rgba(16, 185, 129, 0.17), rgba(39, 39, 42, 0.92));
      border: 1.5px solid rgba(16, 185, 129, 0.5);
    }
    .mode-card-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .mode-icon-wrap {
      width: 42px;
      height: 42px;
      border-radius: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 20px;
    }
    .billing-card .mode-icon-wrap {
      background: rgba(37, 99, 235, 0.28);
      border: 1px solid rgba(96, 165, 250, 0.45);
    }
    .inventory-card .mode-icon-wrap {
      background: rgba(16, 185, 129, 0.25);
      border: 1px solid rgba(52, 211, 153, 0.45);
    }
    .mode-pill {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      padding: 4px 9px;
      border-radius: 999px;
    }
    .billing-card .mode-pill {
      background: rgba(37, 99, 235, 0.25);
      color: #93c5fd;
      border: 1px solid rgba(59, 130, 246, 0.4);
    }
    .inventory-card .mode-pill {
      background: rgba(16, 185, 129, 0.22);
      color: #6ee7b7;
      border: 1px solid rgba(16, 185, 129, 0.4);
    }
    .mode-card-title { font-size: 17px; font-weight: 700; color: #ffffff; }
    .mode-card-desc { font-size: 13px; color: #d4d4d8; line-height: 1.45; }
    .mode-card-cta {
      font-size: 12px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      margin-top: 2px;
    }
    .billing-card .mode-card-cta { color: #93c5fd; }
    .inventory-card .mode-card-cta { color: #6ee7b7; }

    /* ==================== ACTIVE MODE SCREEN ==================== */
    #active-mode-screen {
      display: none;
      flex-direction: column;
      gap: 10px;
    }

    /* Prominent Color-Coded Active Mode Header Bar */
    .active-mode-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 10px 12px;
      border-radius: 13px;
      border: 1.5px solid #3f3f46;
      background: #27272a;
      transition: background 0.18s ease, border-color 0.18s ease;
    }
    .active-mode-header.is-billing {
      background: rgba(37, 99, 235, 0.18);
      border-color: rgba(59, 130, 246, 0.6);
    }
    .active-mode-header.is-inventory {
      background: rgba(16, 185, 129, 0.17);
      border-color: rgba(16, 185, 129, 0.6);
    }
    .switch-mode-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 7px 11px;
      border-radius: 9px;
      background: rgba(24, 24, 27, 0.78);
      border: 1px solid rgba(113, 113, 122, 0.6);
      color: #f4f4f5;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }
    .switch-mode-btn:active { background: #3f3f46; }
    .active-header-right { display: flex; align-items: center; gap: 8px; }
    .active-mode-badge {
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      padding: 5px 11px;
      border-radius: 8px;
      white-space: nowrap;
    }
    .active-mode-badge.billing-badge {
      background: #2563eb;
      color: #ffffff;
      border: 1px solid rgba(147, 197, 253, 0.45);
    }
    .active-mode-badge.inventory-badge {
      background: #059669;
      color: #ffffff;
      border: 1px solid rgba(110, 231, 183, 0.45);
    }
    .ws-mini-dot {
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: #f43f5e;
    }
    .ws-mini-dot.connected {
      background: #34d399;
      box-shadow: 0 0 6px rgba(52, 211, 153, 0.65);
    }

    /* Success Toast Banner */
    .toast-banner {
      display: none;
      padding: 10px 13px;
      border-radius: 11px;
      background: rgba(16, 185, 129, 0.16);
      border: 1px solid rgba(16, 185, 129, 0.4);
      color: #6ee7b7;
      font-size: 12px;
      font-weight: 600;
      line-height: 1.4;
    }

    .scanner-section {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .scanner-wrapper {
      position: relative;
      background: #09090b;
      border: 2px solid #3f3f46;
      border-radius: 16px;
      overflow: hidden;
      min-height: 265px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      transition: border-color 0.14s ease, box-shadow 0.14s ease;
      cursor: crosshair;
      user-select: none;
      -webkit-user-select: none;
    }
    .scanner-wrapper.mode-billing-frame { border-color: rgba(59, 130, 246, 0.35); }
    .scanner-wrapper.mode-inventory-frame { border-color: rgba(16, 185, 129, 0.35); }

    /* Highlighted viewfinder border while HOLD TO SCAN is pressed */
    .scanner-wrapper.trigger-scanning.mode-billing-frame {
      border-color: #3b82f6;
      box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.32);
    }
    .scanner-wrapper.trigger-scanning.mode-inventory-frame {
      border-color: #10b981;
      box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.32);
    }
    .scanner-wrapper.scan-hit {
      border-color: #10b981 !important;
      box-shadow: 0 0 0 4px rgba(16, 185, 129, 0.38) !important;
    }
    #reader { width: 100%; }
    #reader video {
      width: 100% !important;
      object-fit: cover;
      display: block;
    }
    #qr-shaded-region {
      border-color: rgba(9, 9, 11, 0.56) !important;
      transition: box-shadow 0.15s ease;
    }
    .scanner-wrapper.trigger-scanning #qr-shaded-region {
      box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.85);
    }

    /* Laser guide: subtle dashed/dim when aiming, bright glowing laser while holding trigger */
    .laser-guide {
      position: absolute;
      left: 11%;
      right: 11%;
      top: 50%;
      height: 2px;
      background: rgba(255, 255, 255, 0.25);
      transform: translateY(-50%);
      pointer-events: none;
      z-index: 8;
      display: none;
      transition: background 0.12s ease, box-shadow 0.12s ease, height 0.12s ease;
    }
    .scanner-wrapper.live-active .laser-guide { display: block; }
    .scanner-wrapper.trigger-scanning .laser-guide {
      height: 2.5px;
      background: #ef4444;
      box-shadow: 0 0 10px rgba(239, 68, 68, 0.9);
    }

    .focus-ring {
      position: absolute;
      width: 54px;
      height: 54px;
      border: 2px solid #60a5fa;
      border-radius: 12px;
      transform: translate(-50%, -50%) scale(1.25);
      opacity: 0;
      pointer-events: none;
      z-index: 15;
    }
    .focus-ring.pulsing { animation: focusPulse 0.65s ease-out forwards; }
    @keyframes focusPulse {
      0% { opacity: 1; transform: translate(-50%, -50%) scale(1.3); }
      55% { opacity: 1; transform: translate(-50%, -50%) scale(0.95); }
      100% { opacity: 0; transform: translate(-50%, -50%) scale(1); }
    }

    .camera-status-pill {
      position: absolute;
      top: 10px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 10;
      background: rgba(24, 24, 27, 0.86);
      backdrop-filter: blur(6px);
      border: 1px solid rgba(82, 82, 91, 0.85);
      padding: 4px 12px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      color: #e4e4e7;
      white-space: nowrap;
      pointer-events: none;
      transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
    }
    .scanner-wrapper.trigger-scanning .camera-status-pill {
      background: rgba(37, 99, 235, 0.92);
      border-color: rgba(147, 197, 253, 0.7);
      color: #ffffff;
    }
    .scanner-wrapper.trigger-scanning.mode-inventory-frame .camera-status-pill {
      background: rgba(5, 150, 105, 0.92);
      border-color: rgba(110, 231, 183, 0.7);
      color: #ffffff;
    }

    /* 60s Battery-Saver Sleep Overlay ("Tap to Wake Camera") */
    #camera-sleep-overlay {
      display: none;
      position: absolute;
      inset: 0;
      z-index: 20;
      background: rgba(15, 15, 18, 0.94);
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: 20px;
      text-align: center;
      cursor: pointer;
    }
    .sleep-icon {
      width: 48px;
      height: 48px;
      border-radius: 999px;
      background: #27272a;
      border: 1px solid #52525b;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 22px;
    }
    .sleep-title { font-size: 15px; font-weight: 700; color: #f4f4f5; }
    .sleep-sub { font-size: 12px; color: #a1a1aa; max-width: 240px; line-height: 1.4; }
    .wake-pill {
      margin-top: 4px;
      padding: 8px 16px;
      border-radius: 999px;
      background: #2563eb;
      color: #ffffff;
      font-size: 12px;
      font-weight: 700;
      border: 1px solid rgba(147, 197, 253, 0.4);
    }

    .controls-row {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }
    .ctrl-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      padding: 10px 12px;
      border-radius: 11px;
      background: #27272a;
      border: 1px solid #3f3f46;
      color: #e4e4e7;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .ctrl-btn:active { background: #3f3f46; }
    .ctrl-btn.torch-on {
      background: rgba(245, 158, 11, 0.18);
      border-color: rgba(245, 158, 11, 0.55);
      color: #fcd34d;
    }

    .card {
      background: #27272a;
      border: 1px solid #3f3f46;
      border-radius: 12px;
      padding: 11px 14px;
    }
    .last-scan-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .last-scan-label {
      font-size: 11px;
      text-transform: uppercase;
      color: #a1a1aa;
      letter-spacing: 0.04em;
    }
    .scan-count { font-size: 11px; font-weight: 600; color: #93c5fd; }
    .last-scan-code {
      font-family: ui-monospace, monospace;
      font-size: 16px;
      font-weight: 700;
      color: #f4f4f5;
      margin-top: 4px;
      word-break: break-all;
    }

    /* ==================== FIXED BOTTOM "HOLD TO SCAN" TRIGGER BAR ==================== */
    #trigger-bar {
      display: none;
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      z-index: 35;
      padding: 10px 14px calc(14px + env(safe-area-inset-bottom, 0px));
      background: linear-gradient(to top, #18181b 78%, rgba(24, 24, 27, 0));
    }
    .hold-trigger-btn {
      width: 100%;
      height: 64px;
      border-radius: 16px;
      border: 2px solid rgba(96, 165, 250, 0.5);
      background: #2563eb;
      color: #ffffff;
      font-size: 16px;
      font-weight: 800;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
      cursor: pointer;
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
      -webkit-touch-callout: none;
      -webkit-tap-highlight-color: transparent;
      transition: transform 0.08s ease, background 0.12s ease, border-color 0.12s ease, box-shadow 0.12s ease;
    }
    .hold-trigger-btn.inventory-trigger {
      background: #059669;
      border-color: rgba(110, 231, 183, 0.5);
    }
    .hold-trigger-btn.is-held {
      transform: scale(0.975);
      background: #1d4ed8;
      border-color: #ffffff;
      box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.35);
    }
    .hold-trigger-btn.inventory-trigger.is-held {
      background: #047857;
      border-color: #ffffff;
      box-shadow: 0 0 0 4px rgba(16, 185, 129, 0.35);
    }
    .hold-trigger-btn.scan-locked {
      background: #15803d !important;
      border-color: #86efac !important;
    }

    /* Mobile Inventory Lookup & Save Form */
    #inventory-panel {
      display: none;
      flex-direction: column;
      gap: 12px;
    }
    .inv-badge {
      display: inline-block;
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      padding: 3px 8px;
      border-radius: 6px;
    }
    .inv-badge.new-item {
      background: rgba(37, 99, 235, 0.2);
      color: #93c5fd;
      border: 1px solid rgba(59, 130, 246, 0.4);
    }
    .inv-badge.existing-item {
      background: rgba(16, 185, 129, 0.16);
      color: #6ee7b7;
      border: 1px solid rgba(16, 185, 129, 0.35);
    }
    .existing-summary {
      background: #18181b;
      border: 1px solid #3f3f46;
      border-radius: 10px;
      padding: 11px 12px;
      margin-top: 8px;
    }
    .existing-name { font-size: 15px; font-weight: 700; color: #f4f4f5; }
    .existing-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin-top: 6px;
      font-size: 12px;
      color: #a1a1aa;
    }
    .existing-meta strong { color: #f4f4f5; font-family: ui-monospace, monospace; }

    .form-grid { display: flex; flex-direction: column; gap: 10px; margin-top: 10px; }
    .form-row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .field label {
      display: block;
      font-size: 11px;
      font-weight: 600;
      color: #d4d4d8;
      margin-bottom: 4px;
    }
    .field input, .field select {
      width: 100%;
      background: #18181b;
      border: 1px solid #52525b;
      border-radius: 9px;
      padding: 9px 11px;
      color: #f4f4f5;
      font-size: 14px;
    }
    .field input.mono { font-family: ui-monospace, monospace; }
    .field input:focus, .field select:focus {
      outline: none;
      border-color: #10b981;
    }
    .field input[readonly] {
      opacity: 0.75;
      background: #202024;
    }
    .quick-qty-chips { display: flex; gap: 6px; margin-top: 6px; }
    .qty-chip {
      padding: 4px 10px;
      border-radius: 7px;
      background: #18181b;
      border: 1px solid #3f3f46;
      color: #d4d4d8;
      font-family: ui-monospace, monospace;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .qty-chip:active { background: #3f3f46; }
    .stock-preview {
      font-size: 11px;
      color: #a1a1aa;
      margin-top: 5px;
      font-family: ui-monospace, monospace;
    }
    .form-error {
      display: none;
      padding: 8px 10px;
      border-radius: 8px;
      background: rgba(244, 63, 94, 0.16);
      border: 1px solid rgba(244, 63, 94, 0.4);
      color: #fda4af;
      font-size: 12px;
      margin-top: 8px;
    }
    .form-actions { display: flex; gap: 8px; margin-top: 12px; }

    #camera-error-fallback {
      display: none;
      background: rgba(120, 53, 15, 0.28);
      border: 1px solid rgba(245, 158, 11, 0.45);
      color: #fde68a;
      gap: 10px;
      flex-direction: column;
    }
    .err-msg { font-size: 12px; line-height: 1.45; }
    .fallback-actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .btn {
      flex: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 11px 14px;
      border-radius: 10px;
      border: 1px solid #3b82f6;
      background: #2563eb;
      color: #ffffff;
      font-weight: 600;
      font-size: 13px;
      cursor: pointer;
      text-align: center;
    }
    .btn-emerald { border-color: #10b981; background: #059669; }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-secondary {
      background: #3f3f46;
      border-color: #52525b;
      color: #f4f4f5;
    }
    #snap-file, #file-reader-hidden { display: none; }
  </style>
</head>
<body>

  <!-- ==================== 1. INITIAL MODE SELECTION SCREEN ==================== -->
  <div id="mode-selection-screen">
    <div class="brand-bar">
      <div>
        <div class="title">BR Computer POS</div>
        <div class="subtitle">Wireless Phone Barcode Scanner</div>
      </div>
      <div id="ws-badge" class="badge disconnected">
        <span class="dot"></span>
        <span id="ws-text">Connecting...</span>
      </div>
    </div>

    <div class="select-heading">
      <h1>Choose Scanning Mode</h1>
      <p>Select how you want scanned barcodes to be handled on the desktop POS.</p>
    </div>

    <div class="mode-cards">
      <!-- Billing Mode Card (Blue Accent) -->
      <button id="select-billing-btn" type="button" class="mode-card billing-card">
        <div class="mode-card-top">
          <div class="mode-icon-wrap">🛒</div>
          <span class="mode-pill">POS Billing</span>
        </div>
        <div>
          <div class="mode-card-title">Billing Mode</div>
          <div class="mode-card-desc">Scan products straight into the POS Billing Cart</div>
        </div>
        <div class="mode-card-cta">Open Billing Scanner →</div>
      </button>

      <!-- Inventory Mode Card (Emerald Accent) -->
      <button id="select-inventory-btn" type="button" class="mode-card inventory-card">
        <div class="mode-card-top">
          <div class="mode-icon-wrap">📦</div>
          <span class="mode-pill">Stock Control</span>
        </div>
        <div>
          <div class="mode-card-title">Inventory Mode</div>
          <div class="mode-card-desc">Add new products or update existing stock</div>
        </div>
        <div class="mode-card-cta">Open Inventory Scanner →</div>
      </button>
    </div>
  </div>

  <!-- ==================== 2. ACTIVE SCANNER SCREEN ==================== -->
  <div id="active-mode-screen">
    <!-- Prominent Color-Coded Mode Header -->
    <div id="active-mode-header" class="active-mode-header is-billing">
      <button id="switch-mode-btn" type="button" class="switch-mode-btn">
        ← Switch Mode
      </button>

      <div class="active-header-right">
        <span id="active-mode-badge" class="active-mode-badge billing-badge">BILLING MODE</span>
        <span id="ws-mini-dot" class="ws-mini-dot" title="POS WebSocket Status"></span>
      </div>
    </div>

    <div id="toast-banner" class="toast-banner"></div>

    <!-- Live Camera Viewfinder Section -->
    <div id="scanner-section" class="scanner-section">
      <div id="scanner-wrapper" class="scanner-wrapper mode-billing-frame">
        <div id="camera-pill" class="camera-status-pill">Starting HD rear camera...</div>
        <div class="laser-guide"></div>
        <div id="focus-ring" class="focus-ring"></div>
        <div id="reader"></div>

        <!-- 60-Second Idle / Background Tab Sleep Overlay -->
        <div id="camera-sleep-overlay">
          <div class="sleep-icon">🌙</div>
          <div class="sleep-title">Camera Paused to Save Battery</div>
          <div class="sleep-sub">Camera automatically sleeps after 60s of inactivity.</div>
          <div class="wake-pill">Tap to Wake Camera</div>
        </div>
      </div>

      <div class="controls-row">
        <button id="torch-btn" type="button" class="ctrl-btn">
          <span>⚡</span>
          <span id="torch-label">Flashlight: OFF</span>
        </button>
        <button id="refocus-btn" type="button" class="ctrl-btn">
          <span>🎯</span>
          <span>Refocus / Restart</span>
        </button>
      </div>

      <div id="billing-status-card" class="card">
        <div class="last-scan-header">
          <span id="status-card-label" class="last-scan-label">POS Billing Cart</span>
          <span id="scan-count" class="scan-count">0 scanned</span>
        </div>
        <div id="last-code" class="last-scan-code">Aim &amp; press HOLD TO SCAN below</div>
      </div>
    </div>

    <!-- Mobile Inventory Form Panel (Shown after scanning a barcode in Inventory Mode) -->
    <div id="inventory-panel">
      <!-- NEW PRODUCT FORM -->
      <form id="new-product-form" class="card" style="display:none;">
        <div class="last-scan-header">
          <span class="inv-badge new-item">New Barcode</span>
          <span style="font-size:11px;color:#a1a1aa;">Add to Inventory</span>
        </div>

        <div class="form-grid">
          <div class="field">
            <label>Barcode</label>
            <input id="new-barcode" type="text" class="mono" readonly />
          </div>
          <div class="field">
            <label>Product Name *</label>
            <input id="new-name" type="text" required placeholder="e.g. Kingston NV2 1TB NVMe SSD" />
          </div>
          <div class="field">
            <label>Category</label>
            <select id="new-category">
              <option value="Accessories">Accessories</option>
              <option value="Processors">Processors</option>
              <option value="Motherboards">Motherboards</option>
              <option value="RAM">RAM</option>
              <option value="Storage">Storage</option>
              <option value="Graphics Cards">Graphics Cards</option>
              <option value="Power Supply">Power Supply</option>
              <option value="Cases & Cooling">Cases &amp; Cooling</option>
              <option value="Monitors">Monitors</option>
              <option value="Laptops">Laptops</option>
              <option value="Peripherals">Peripherals</option>
              <option value="Networking">Networking</option>
              <option value="Cables & Adapters">Cables &amp; Adapters</option>
              <option value="Cooling & Maintenance">Cooling &amp; Maintenance</option>
            </select>
          </div>
          <div class="form-row-2">
            <div class="field">
              <label>Buying Price *</label>
              <input id="new-buying" type="number" class="mono" required min="0" step="0.01" placeholder="0.00" />
            </div>
            <div class="field">
              <label>Selling Price *</label>
              <input id="new-selling" type="number" class="mono" required min="0" step="0.01" placeholder="0.00" />
            </div>
          </div>
          <div class="form-row-2">
            <div class="field">
              <label>Stock Qty *</label>
              <input id="new-stock" type="number" class="mono" required min="0" step="1" value="1" />
            </div>
            <div class="field">
              <label>Warranty (Months)</label>
              <input id="new-warranty" type="number" class="mono" min="0" step="1" value="12" />
            </div>
          </div>
        </div>

        <div id="new-form-error" class="form-error"></div>

        <div class="form-actions">
          <button id="cancel-new-btn" type="button" class="btn btn-secondary" style="flex:0.75;">Cancel</button>
          <button id="save-new-btn" type="submit" class="btn btn-emerald">Save New Product</button>
        </div>
      </form>

      <!-- EXISTING PRODUCT UPDATE / RESTOCK FORM -->
      <form id="existing-product-form" class="card" style="display:none;">
        <div class="last-scan-header">
          <span class="inv-badge existing-item">Existing Product</span>
          <span id="exist-barcode-label" style="font-size:11px;color:#a1a1aa;font-family:ui-monospace,monospace;"></span>
        </div>

        <div class="existing-summary">
          <div id="exist-name" class="existing-name"></div>
          <div class="existing-meta">
            <span>Current Stock: <strong id="exist-curr-stock">0</strong></span>
            <span>Selling: <strong id="exist-curr-price">0.00</strong></span>
            <span>Category: <strong id="exist-curr-cat">-</strong></span>
          </div>
        </div>

        <div class="form-grid">
          <div class="field">
            <label>Add New Stock (+Qty)</label>
            <input id="exist-add-qty" type="number" class="mono" min="0" step="1" value="1" required />
            <div class="quick-qty-chips">
              <button type="button" class="qty-chip" data-qty="0">+0 (Price only)</button>
              <button type="button" class="qty-chip" data-qty="1">+1</button>
              <button type="button" class="qty-chip" data-qty="5">+5</button>
              <button type="button" class="qty-chip" data-qty="10">+10</button>
            </div>
            <div id="exist-stock-preview" class="stock-preview"></div>
          </div>

          <div class="form-row-2">
            <div class="field">
              <label>Buying Price *</label>
              <input id="exist-buying" type="number" class="mono" required min="0" step="0.01" />
            </div>
            <div class="field">
              <label>Selling Price *</label>
              <input id="exist-selling" type="number" class="mono" required min="0" step="0.01" />
            </div>
          </div>
        </div>

        <div id="exist-form-error" class="form-error"></div>

        <div class="form-actions">
          <button id="cancel-exist-btn" type="button" class="btn btn-secondary" style="flex:0.75;">Cancel</button>
          <button id="save-exist-btn" type="submit" class="btn btn-emerald">Update Product</button>
        </div>
      </form>
    </div>

    <!-- Hidden Fallback: ONLY displayed if live getUserMedia camera fails to start -->
    <div id="camera-error-fallback" class="card">
      <div id="camera-error-text" class="err-msg"></div>
      <div class="fallback-actions">
        <button id="retry-camera-btn" type="button" class="btn">Retry Live Camera</button>
        <label for="snap-file" class="btn btn-secondary">Fallback: Photo Scan</label>
        <input id="snap-file" type="file" accept="image/*" capture="environment" />
      </div>
    </div>
  </div>

  <!-- Fixed Bottom Thumb-Friendly HOLD TO SCAN Trigger Button -->
  <div id="trigger-bar">
    <button id="hold-scan-btn" type="button" class="hold-trigger-btn">
      <span id="hold-scan-icon">⌖</span>
      <span id="hold-scan-label">HOLD TO SCAN</span>
    </button>
  </div>

  <div id="file-reader-hidden"></div>

  <script>
    (function() {
      const IDLE_SLEEP_MS = 60000; // 60 seconds battery-saver camera timeout
      let currentMode = null; // null | 'billing' | 'inventory'
      let totalScans = 0;
      let ws = null;
      let audioCtx = null;
      let liveScanner = null;
      let isStartingCamera = false;
      let isCameraAsleep = false;
      let isTriggerHeld = false;
      let isTriggerArmed = false; // Disarms immediately after 1 barcode until button is released
      let inventoryBusy = false;
      let activeExistingProduct = null;
      let torchEnabled = false;
      let toastTimer = null;
      let idleSleepTimer = null;

      const modeSelectionScreen = document.getElementById('mode-selection-screen');
      const activeModeScreen = document.getElementById('active-mode-screen');
      const selectBillingBtn = document.getElementById('select-billing-btn');
      const selectInventoryBtn = document.getElementById('select-inventory-btn');
      const switchModeBtn = document.getElementById('switch-mode-btn');
      const activeModeHeader = document.getElementById('active-mode-header');
      const activeModeBadge = document.getElementById('active-mode-badge');

      const badge = document.getElementById('ws-badge');
      const wsText = document.getElementById('ws-text');
      const wsMiniDot = document.getElementById('ws-mini-dot');
      const toastBanner = document.getElementById('toast-banner');

      const scannerSection = document.getElementById('scanner-section');
      const wrapperEl = document.getElementById('scanner-wrapper');
      const cameraPillEl = document.getElementById('camera-pill');
      const focusRingEl = document.getElementById('focus-ring');
      const sleepOverlayEl = document.getElementById('camera-sleep-overlay');
      const torchBtn = document.getElementById('torch-btn');
      const torchLabelEl = document.getElementById('torch-label');
      const refocusBtn = document.getElementById('refocus-btn');
      const statusCardLabel = document.getElementById('status-card-label');
      const lastCodeEl = document.getElementById('last-code');
      const scanCountEl = document.getElementById('scan-count');

      const triggerBarEl = document.getElementById('trigger-bar');
      const holdScanBtn = document.getElementById('hold-scan-btn');
      const holdScanLabel = document.getElementById('hold-scan-label');

      const inventoryPanel = document.getElementById('inventory-panel');
      const newForm = document.getElementById('new-product-form');
      const newBarcodeInput = document.getElementById('new-barcode');
      const newNameInput = document.getElementById('new-name');
      const newCategoryInput = document.getElementById('new-category');
      const newBuyingInput = document.getElementById('new-buying');
      const newSellingInput = document.getElementById('new-selling');
      const newStockInput = document.getElementById('new-stock');
      const newWarrantyInput = document.getElementById('new-warranty');
      const newFormError = document.getElementById('new-form-error');
      const saveNewBtn = document.getElementById('save-new-btn');
      const cancelNewBtn = document.getElementById('cancel-new-btn');

      const existForm = document.getElementById('existing-product-form');
      const existBarcodeLabel = document.getElementById('exist-barcode-label');
      const existNameEl = document.getElementById('exist-name');
      const existCurrStockEl = document.getElementById('exist-curr-stock');
      const existCurrPriceEl = document.getElementById('exist-curr-price');
      const existCurrCatEl = document.getElementById('exist-curr-cat');
      const existAddQtyInput = document.getElementById('exist-add-qty');
      const existStockPreview = document.getElementById('exist-stock-preview');
      const existBuyingInput = document.getElementById('exist-buying');
      const existSellingInput = document.getElementById('exist-selling');
      const existFormError = document.getElementById('exist-form-error');
      const saveExistBtn = document.getElementById('save-exist-btn');
      const cancelExistBtn = document.getElementById('cancel-exist-btn');

      const fallbackCardEl = document.getElementById('camera-error-fallback');
      const fallbackTextEl = document.getElementById('camera-error-text');
      const retryBtn = document.getElementById('retry-camera-btn');
      const snapInput = document.getElementById('snap-file');

      function getStandbyPillText() {
        return 'Ready • Hold button below to scan';
      }

      function showToast(msg) {
        if (toastTimer) clearTimeout(toastTimer);
        toastBanner.textContent = msg;
        toastBanner.style.display = 'block';
        toastTimer = setTimeout(function() {
          toastBanner.style.display = 'none';
        }, 3200);
      }

      function ensureAudioContext() {
        try {
          const Ctx = window.AudioContext || window.webkitAudioContext;
          if (!Ctx) return null;
          if (!audioCtx) audioCtx = new Ctx();
          if (audioCtx.state === 'suspended') {
            audioCtx.resume();
          }
          return audioCtx;
        } catch (_) {
          return null;
        }
      }

      function hideInternalPausedBanner() {
        if (liveScanner && liveScanner.scannerPausedUiElement) {
          liveScanner.scannerPausedUiElement.style.opacity = '0';
          liveScanner.scannerPausedUiElement.style.pointerEvents = 'none';
        }
      }

      // Put html5-qrcode into decode-paused standby while keeping <video> live & warm!
      function pauseDecodingKeepPreviewWarm() {
        if (!liveScanner) return;
        hideInternalPausedBanner();
        const state = liveScanner.getState ? liveScanner.getState() : 0;
        if (state === 2) {
          try {
            liveScanner.pause(false); // false = keep <video> playing with zero lag!
            hideInternalPausedBanner();
          } catch (_) {}
        }
      }

      // Resume frame decoding instantaneously when HOLD TO SCAN is pressed
      function resumeDecodingNow() {
        if (!liveScanner) return;
        hideInternalPausedBanner();
        const state = liveScanner.getState ? liveScanner.getState() : 0;
        if (state === 3) {
          try {
            liveScanner.resume();
          } catch (_) {}
        }
      }

      // Freeze both decoding and <video> when opening an Inventory Form
      function freezeCameraForForm() {
        if (!liveScanner) return;
        const state = liveScanner.getState ? liveScanner.getState() : 0;
        if (state === 2) {
          try {
            liveScanner.pause(true);
            hideInternalPausedBanner();
          } catch (_) {}
        } else if (state === 3) {
          const videoEl = document.querySelector('#reader video');
          if (videoEl && videoEl.pause) {
            try { videoEl.pause(); } catch (_) {}
          }
        }
      }

      function clearIdleSleepTimer() {
        if (idleSleepTimer) {
          clearTimeout(idleSleepTimer);
          idleSleepTimer = null;
        }
      }

      function resetIdleSleepTimer() {
        clearIdleSleepTimer();
        if (!currentMode || isCameraAsleep || inventoryPanel.style.display === 'flex') {
          return;
        }
        idleSleepTimer = setTimeout(function() {
          if (!isTriggerHeld && currentMode && inventoryPanel.style.display !== 'flex') {
            sleepCameraForBattery();
          }
        }, IDLE_SLEEP_MS);
      }

      function sleepCameraForBattery() {
        clearIdleSleepTimer();
        isTriggerHeld = false;
        isTriggerArmed = false;
        isCameraAsleep = true;
        resetTriggerButtonUi();
        wrapperEl.classList.remove('trigger-scanning');

        stopCameraCompletely().finally(function() {
          if (currentMode && isCameraAsleep) {
            sleepOverlayEl.style.display = 'flex';
            cameraPillEl.textContent = 'Camera sleeping';
          }
        });
      }

      function wakeCameraFromSleep(andStartScanning) {
        if (!currentMode) return;
        isCameraAsleep = false;
        sleepOverlayEl.style.display = 'none';
        startLiveCamera(Boolean(andStartScanning));
      }

      sleepOverlayEl.addEventListener('click', function(e) {
        e.stopPropagation();
        ensureAudioContext();
        wakeCameraFromSleep(false);
      });

      // Automatically sleep camera when phone tab is hidden or phone screen locks
      document.addEventListener('visibilitychange', function() {
        if (document.hidden && currentMode && !isCameraAsleep) {
          sleepCameraForBattery();
        }
      });

      function resetTriggerButtonUi() {
        holdScanBtn.classList.remove('is-held', 'scan-locked');
        holdScanLabel.textContent = 'HOLD TO SCAN';
      }

      // ==================== HOLD-TO-SCAN TRIGGER HANDLERS ====================
      function onTriggerPress() {
        if (!currentMode || inventoryBusy || inventoryPanel.style.display === 'flex') return;
        ensureAudioContext();
        clearIdleSleepTimer();

        isTriggerHeld = true;
        isTriggerArmed = true;

        holdScanBtn.classList.remove('scan-locked');
        holdScanBtn.classList.add('is-held');
        holdScanLabel.textContent = 'SCANNING...';
        wrapperEl.classList.add('trigger-scanning');

        if (isCameraAsleep) {
          cameraPillEl.textContent = 'Waking camera & scanning...';
          wakeCameraFromSleep(true);
          return;
        }

        cameraPillEl.textContent = '● Scanning... Point at barcode';
        resumeDecodingNow();
      }

      function onTriggerRelease() {
        if (!isTriggerHeld && !holdScanBtn.classList.contains('is-held')) return;
        isTriggerHeld = false;
        isTriggerArmed = false;

        wrapperEl.classList.remove('trigger-scanning');
        resetTriggerButtonUi();

        if (currentMode && !isCameraAsleep && inventoryPanel.style.display !== 'flex') {
          pauseDecodingKeepPreviewWarm();
          cameraPillEl.textContent = getStandbyPillText();
          resetIdleSleepTimer();
        }
      }

      holdScanBtn.addEventListener('contextmenu', function(e) {
        e.preventDefault();
      });

      holdScanBtn.addEventListener('touchstart', function(e) {
        e.preventDefault();
        onTriggerPress();
      }, { passive: false });

      holdScanBtn.addEventListener('touchend', function(e) {
        e.preventDefault();
        onTriggerRelease();
      }, { passive: false });

      holdScanBtn.addEventListener('touchcancel', function(e) {
        e.preventDefault();
        onTriggerRelease();
      }, { passive: false });

      holdScanBtn.addEventListener('mousedown', function(e) {
        if (e.button !== 0) return;
        e.preventDefault();
        onTriggerPress();
      });

      holdScanBtn.addEventListener('mouseup', function() {
        onTriggerRelease();
      });

      holdScanBtn.addEventListener('mouseleave', function() {
        onTriggerRelease();
      });

      window.addEventListener('blur', function() {
        onTriggerRelease();
      });

      function getActiveVideoTrack() {
        const videoEl = document.querySelector('#reader video');
        if (!videoEl || !videoEl.srcObject || !videoEl.srcObject.getVideoTracks) {
          return null;
        }
        const tracks = videoEl.srcObject.getVideoTracks();
        return tracks && tracks.length > 0 ? tracks[0] : null;
      }

      function applyContinuousAutofocus() {
        const track = getActiveVideoTrack();
        if (!track || !track.applyConstraints) return Promise.resolve(false);

        const caps = track.getCapabilities ? track.getCapabilities() : {};
        const modes = caps && Array.isArray(caps.focusMode) ? caps.focusMode : [];

        if (modes.indexOf('single-shot') !== -1 && modes.indexOf('continuous') !== -1) {
          return track.applyConstraints({ advanced: [{ focusMode: 'single-shot' }] })
            .catch(function() {})
            .then(function() {
              return new Promise(function(resolve) {
                setTimeout(function() {
                  track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] })
                    .then(function() { resolve(true); })
                    .catch(function() { resolve(false); });
                }, 220);
              });
            });
        }

        return track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] })
          .then(function() { return true; })
          .catch(function() { return false; });
      }

      function updateTorchUi(isOn) {
        torchEnabled = isOn;
        if (isOn) {
          torchBtn.classList.add('torch-on');
          torchLabelEl.textContent = 'Flashlight: ON';
        } else {
          torchBtn.classList.remove('torch-on');
          torchLabelEl.textContent = 'Flashlight: OFF';
        }
      }

      function stopCameraCompletely() {
        updateTorchUi(false);
        wrapperEl.classList.remove('live-active', 'trigger-scanning');
        if (!liveScanner) return Promise.resolve();
        const state = liveScanner.getState ? liveScanner.getState() : 0;
        if (state === 2 || state === 3 || liveScanner.isScanning) {
          return liveScanner.stop().catch(function() {});
        }
        return Promise.resolve();
      }

      function returnFromInventoryFormToStandby() {
        inventoryBusy = false;
        activeExistingProduct = null;
        isTriggerHeld = false;
        isTriggerArmed = false;
        resetTriggerButtonUi();

        inventoryPanel.style.display = 'none';
        newForm.style.display = 'none';
        existForm.style.display = 'none';
        scannerSection.style.display = 'flex';
        triggerBarEl.style.display = 'block';

        if (isCameraAsleep) {
          wakeCameraFromSleep(false);
          return;
        }

        const videoEl = document.querySelector('#reader video');
        if (videoEl && videoEl.paused && videoEl.play) {
          videoEl.play().catch(function() {});
        }
        pauseDecodingKeepPreviewWarm();
        cameraPillEl.textContent = getStandbyPillText();
        applyContinuousAutofocus();
        resetIdleSleepTimer();
      }

      // Enter chosen mode from Mode Selection Screen
      function enterMode(chosenMode) {
        ensureAudioContext();
        currentMode = chosenMode;
        isCameraAsleep = false;
        isTriggerHeld = false;
        isTriggerArmed = false;
        inventoryBusy = false;
        activeExistingProduct = null;

        if (toastTimer) clearTimeout(toastTimer);
        toastBanner.style.display = 'none';
        sleepOverlayEl.style.display = 'none';
        inventoryPanel.style.display = 'none';
        newForm.style.display = 'none';
        existForm.style.display = 'none';
        fallbackCardEl.style.display = 'none';
        scannerSection.style.display = 'flex';
        triggerBarEl.style.display = 'block';
        resetTriggerButtonUi();

        if (chosenMode === 'billing') {
          activeModeHeader.className = 'active-mode-header is-billing';
          activeModeBadge.className = 'active-mode-badge billing-badge';
          activeModeBadge.textContent = 'BILLING MODE';
          wrapperEl.classList.remove('mode-inventory-frame');
          wrapperEl.classList.add('mode-billing-frame');
          holdScanBtn.classList.remove('inventory-trigger');
          statusCardLabel.textContent = 'POS Billing Cart';
          scanCountEl.style.display = 'inline';
          lastCodeEl.textContent = 'Aim & press HOLD TO SCAN below';
        } else {
          activeModeHeader.className = 'active-mode-header is-inventory';
          activeModeBadge.className = 'active-mode-badge inventory-badge';
          activeModeBadge.textContent = 'INVENTORY MODE';
          wrapperEl.classList.remove('mode-billing-frame');
          wrapperEl.classList.add('mode-inventory-frame');
          holdScanBtn.classList.add('inventory-trigger');
          statusCardLabel.textContent = 'Inventory Lookup • Add or Restock';
          scanCountEl.style.display = 'none';
          lastCodeEl.textContent = 'Aim & press HOLD TO SCAN to lookup';
        }

        modeSelectionScreen.style.display = 'none';
        activeModeScreen.style.display = 'flex';

        startLiveCamera(false);
      }

      // Return to Mode Selection Screen ("← Switch Mode")
      function returnToModeSelection() {
        clearIdleSleepTimer();
        currentMode = null;
        isCameraAsleep = false;
        isTriggerHeld = false;
        isTriggerArmed = false;
        inventoryBusy = false;
        activeExistingProduct = null;
        if (toastTimer) clearTimeout(toastTimer);
        toastBanner.style.display = 'none';
        sleepOverlayEl.style.display = 'none';
        inventoryPanel.style.display = 'none';
        fallbackCardEl.style.display = 'none';
        triggerBarEl.style.display = 'none';

        stopCameraCompletely().finally(function() {
          activeModeScreen.style.display = 'none';
          modeSelectionScreen.style.display = 'flex';
        });
      }

      selectBillingBtn.addEventListener('click', function() {
        enterMode('billing');
      });

      selectInventoryBtn.addEventListener('click', function() {
        enterMode('inventory');
      });

      switchModeBtn.addEventListener('click', function() {
        returnToModeSelection();
      });

      // Flashlight / Torch toggle button
      torchBtn.addEventListener('click', function() {
        ensureAudioContext();
        if (isCameraAsleep) {
          wakeCameraFromSleep(false);
          return;
        }
        resetIdleSleepTimer();
        const track = getActiveVideoTrack();
        if (!track || !track.applyConstraints) {
          cameraPillEl.textContent = 'Start camera first for flashlight';
          return;
        }

        const nextTorch = !torchEnabled;
        track.applyConstraints({ advanced: [{ torch: nextTorch }] })
          .then(function() {
            updateTorchUi(nextTorch);
          })
          .catch(function() {
            if (liveScanner && liveScanner.applyVideoConstraints) {
              liveScanner.applyVideoConstraints({ advanced: [{ torch: nextTorch }] })
                .then(function() {
                  updateTorchUi(nextTorch);
                })
                .catch(function() {
                  cameraPillEl.textContent = 'Flashlight not supported on this browser';
                  setTimeout(function() {
                    cameraPillEl.textContent = getStandbyPillText();
                  }, 1800);
                });
            } else {
              cameraPillEl.textContent = 'Flashlight not supported on this browser';
              setTimeout(function() {
                cameraPillEl.textContent = getStandbyPillText();
              }, 1800);
            }
          });
      });

      // Tap anywhere on camera preview to trigger autofocus
      wrapperEl.addEventListener('click', function(e) {
        if (isCameraAsleep) return;
        ensureAudioContext();
        resetIdleSleepTimer();
        const rect = wrapperEl.getBoundingClientRect();
        focusRingEl.style.left = (e.clientX - rect.left) + 'px';
        focusRingEl.style.top = (e.clientY - rect.top) + 'px';
        focusRingEl.classList.remove('pulsing');
        void focusRingEl.offsetWidth;
        focusRingEl.classList.add('pulsing');

        cameraPillEl.textContent = 'Focusing...';
        applyContinuousAutofocus().finally(function() {
          setTimeout(function() {
            if (cameraPillEl.textContent === 'Focusing...') {
              cameraPillEl.textContent = isTriggerArmed
                ? '● Scanning... Point at barcode'
                : getStandbyPillText();
            }
          }, 450);
        });
      });

      // Refocus / Restart Camera button
      refocusBtn.addEventListener('click', function() {
        ensureAudioContext();
        if (isStartingCamera || !currentMode) return;

        isCameraAsleep = false;
        sleepOverlayEl.style.display = 'none';
        cameraPillEl.textContent = 'Restarting & refocusing camera...';
        stopCameraCompletely().finally(function() {
          if (currentMode) {
            startLiveCamera(isTriggerHeld && isTriggerArmed);
          }
        });
      });

      function playBeepAndVibrate() {
        try {
          if (navigator.vibrate) {
            navigator.vibrate(75);
          }
        } catch (_) {}

        try {
          const ctx = ensureAudioContext();
          if (!ctx) return;

          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(1100, ctx.currentTime);
          gain.gain.setValueAtTime(0.2, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.09);

          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.09);
        } catch (_) {}
      }

      function animateHitFlash() {
        wrapperEl.classList.add('scan-hit');
        setTimeout(function() {
          wrapperEl.classList.remove('scan-hit');
        }, 280);
      }

      function updateExistingStockPreview() {
        if (!activeExistingProduct) return;
        const curr = Number(activeExistingProduct.stock_qty || 0);
        const added = Math.max(0, Math.trunc(Number(existAddQtyInput.value || 0)));
        existStockPreview.textContent =
          'Resulting Stock: ' + curr + ' + ' + added + ' = ' + (curr + added) + ' units';
      }

      existAddQtyInput.addEventListener('input', updateExistingStockPreview);

      const qtyChips = document.querySelectorAll('.qty-chip');
      for (let i = 0; i < qtyChips.length; i++) {
        qtyChips[i].addEventListener('click', function() {
          const val = this.getAttribute('data-qty') || '0';
          existAddQtyInput.value = val;
          updateExistingStockPreview();
        });
      }

      function openNewProductForm(barcode) {
        clearIdleSleepTimer();
        activeExistingProduct = null;
        triggerBarEl.style.display = 'none';
        scannerSection.style.display = 'none';
        inventoryPanel.style.display = 'flex';
        existForm.style.display = 'none';
        newForm.style.display = 'block';
        newFormError.style.display = 'none';
        saveNewBtn.disabled = false;
        saveNewBtn.textContent = 'Save New Product';

        newBarcodeInput.value = barcode;
        newNameInput.value = '';
        newCategoryInput.value = 'Accessories';
        newBuyingInput.value = '';
        newSellingInput.value = '';
        newStockInput.value = '1';
        newWarrantyInput.value = '12';

        setTimeout(function() {
          newNameInput.focus();
        }, 80);
      }

      function openExistingProductForm(product) {
        clearIdleSleepTimer();
        activeExistingProduct = product;
        triggerBarEl.style.display = 'none';
        scannerSection.style.display = 'none';
        inventoryPanel.style.display = 'flex';
        newForm.style.display = 'none';
        existForm.style.display = 'block';
        existFormError.style.display = 'none';
        saveExistBtn.disabled = false;
        saveExistBtn.textContent = 'Update Product';

        existBarcodeLabel.textContent = product.barcode;
        existNameEl.textContent = product.name;
        existCurrStockEl.textContent = String(product.stock_qty);
        existCurrPriceEl.textContent = Number(product.selling_price || 0).toFixed(2);
        existCurrCatEl.textContent = product.category || 'Accessories';

        existAddQtyInput.value = '1';
        existBuyingInput.value = String(product.buying_price ?? 0);
        existSellingInput.value = String(product.selling_price ?? 0);
        updateExistingStockPreview();

        setTimeout(function() {
          existAddQtyInput.focus();
          existAddQtyInput.select();
        }, 80);
      }

      cancelNewBtn.addEventListener('click', function() {
        returnFromInventoryFormToStandby();
      });

      cancelExistBtn.addEventListener('click', function() {
        returnFromInventoryFormToStandby();
      });

      newForm.addEventListener('submit', function(e) {
        e.preventDefault();
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          newFormError.textContent = 'Not connected to POS server.';
          newFormError.style.display = 'block';
          return;
        }

        newFormError.style.display = 'none';
        saveNewBtn.disabled = true;
        saveNewBtn.textContent = 'Saving...';

        ws.send(JSON.stringify({
          type: 'inventory:save',
          payload: {
            barcode: newBarcodeInput.value.trim(),
            name: newNameInput.value.trim(),
            category: newCategoryInput.value,
            buying_price: Number(newBuyingInput.value),
            selling_price: Number(newSellingInput.value),
            stock_qty: Math.trunc(Number(newStockInput.value || 0)),
            warranty_months: Math.max(0, Math.trunc(Number(newWarrantyInput.value || 0)))
          }
        }));
      });

      existForm.addEventListener('submit', function(e) {
        e.preventDefault();
        if (!activeExistingProduct) return;
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          existFormError.textContent = 'Not connected to POS server.';
          existFormError.style.display = 'block';
          return;
        }

        existFormError.style.display = 'none';
        saveExistBtn.disabled = true;
        saveExistBtn.textContent = 'Updating...';

        ws.send(JSON.stringify({
          type: 'inventory:save',
          payload: {
            barcode: activeExistingProduct.barcode,
            added_qty: Math.max(0, Math.trunc(Number(existAddQtyInput.value || 0))),
            buying_price: Number(existBuyingInput.value),
            selling_price: Number(existSellingInput.value)
          }
        }));
      });

      function handleDetectedBarcode(rawCode, fromFileFallback) {
        if (!currentMode) return;
        // Only accept live camera scans while HOLD TO SCAN is actively held & armed!
        if (!fromFileFallback && (!isTriggerHeld || !isTriggerArmed)) {
          return;
        }

        const code = String(rawCode || '').trim();
        if (!code) return;

        // Disarm immediately so holding the button won't scan again until released & pressed again
        isTriggerArmed = false;
        wrapperEl.classList.remove('trigger-scanning');

        if (isTriggerHeld) {
          holdScanBtn.classList.add('scan-locked');
          holdScanLabel.textContent = '✓ SCANNED • RELEASE BUTTON';
        }

        // INVENTORY MODE: Freeze camera and request product lookup over WebSocket
        if (currentMode === 'inventory') {
          if (inventoryBusy) return;
          if (!ws || ws.readyState !== WebSocket.OPEN) {
            cameraPillEl.textContent = 'Wait for POS connection...';
            return;
          }

          inventoryBusy = true;
          playBeepAndVibrate();
          animateHitFlash();
          freezeCameraForForm();
          lastCodeEl.textContent = 'Looking up ' + code + '...';
          cameraPillEl.textContent = 'Looking up ' + code + '...';

          ws.send(JSON.stringify({
            type: 'inventory:lookup',
            barcode: code
          }));
          return;
        }

        // BILLING MODE: Pause decoding (keep live preview warm) and send barcode to POS Cart
        pauseDecodingKeepPreviewWarm();
        totalScans += 1;
        lastCodeEl.textContent = code;
        scanCountEl.textContent = totalScans + ' scanned';
        cameraPillEl.textContent = '✓ Sent ' + code + ' • Release button';

        playBeepAndVibrate();
        animateHitFlash();
        resetIdleSleepTimer();

        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'scan', barcode: code }));
        }
      }

      function updateConnectionUi(isConnected, labelText) {
        badge.className = isConnected ? 'badge connected' : 'badge disconnected';
        wsText.textContent = labelText;
        if (isConnected) {
          wsMiniDot.classList.add('connected');
        } else {
          wsMiniDot.classList.remove('connected');
        }
      }

      function connectWs() {
        ws = new WebSocket('wss://' + location.host + '/ws');

        ws.onopen = function() {
          updateConnectionUi(true, 'Connected');
        };

        ws.onmessage = function(event) {
          try {
            const msg = JSON.parse(String(event.data));
            if (currentMode !== 'inventory') return;

            if (msg.type === 'inventory:lookup:result') {
              if (!msg.ok) {
                showToast('Lookup error: ' + (msg.error || 'Unknown error'));
                returnFromInventoryFormToStandby();
                return;
              }
              if (msg.exists && msg.product) {
                openExistingProductForm(msg.product);
              } else {
                openNewProductForm(msg.barcode);
              }
            } else if (msg.type === 'inventory:save:result') {
              if (!msg.ok) {
                const errText = msg.error || 'Failed to save product.';
                if (newForm.style.display !== 'none') {
                  newFormError.textContent = errText;
                  newFormError.style.display = 'block';
                  saveNewBtn.disabled = false;
                  saveNewBtn.textContent = 'Save New Product';
                } else {
                  existFormError.textContent = errText;
                  existFormError.style.display = 'block';
                  saveExistBtn.disabled = false;
                  saveExistBtn.textContent = 'Update Product';
                }
                return;
              }

              try {
                if (navigator.vibrate) navigator.vibrate([45, 40, 45]);
              } catch (_) {}

              const p = msg.product;
              const verb = msg.action === 'created' ? 'Added' : 'Updated';
              showToast('✓ ' + verb + ' "' + p.name + '" (Stock: ' + p.stock_qty + ')');
              lastCodeEl.textContent = p.barcode + ' • ' + p.name;
              returnFromInventoryFormToStandby();
            }
          } catch (_) {}
        };

        ws.onclose = function() {
          updateConnectionUi(false, 'Reconnecting...');
          setTimeout(connectWs, 1800);
        };

        ws.onerror = function() {
          updateConnectionUi(false, 'Offline');
        };
      }

      connectWs();

      const supportedFormats = window.Html5QrcodeSupportedFormats
        ? [
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.UPC_A,
            Html5QrcodeSupportedFormats.UPC_E,
            Html5QrcodeSupportedFormats.CODE_128,
            Html5QrcodeSupportedFormats.CODE_39,
            Html5QrcodeSupportedFormats.QR_CODE
          ]
        : undefined;

      function showCameraFallback(reason) {
        wrapperEl.classList.remove('live-active');
        cameraPillEl.textContent = 'Live camera unavailable';
        fallbackTextEl.textContent = reason;
        fallbackCardEl.style.display = 'flex';
      }

      const hdVideoConstraints = {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
        focusMode: { ideal: 'continuous' }
      };

      function onCameraReady(shouldDecodeImmediately) {
        isStartingCamera = false;
        if (!currentMode || isCameraAsleep) {
          stopCameraCompletely();
          return;
        }

        hideInternalPausedBanner();
        wrapperEl.classList.add('live-active');
        fallbackCardEl.style.display = 'none';
        sleepOverlayEl.style.display = 'none';
        applyContinuousAutofocus();

        if (shouldDecodeImmediately || (isTriggerHeld && isTriggerArmed)) {
          wrapperEl.classList.add('trigger-scanning');
          cameraPillEl.textContent = '● Scanning... Point at barcode';
          resumeDecodingNow();
        } else {
          pauseDecodingKeepPreviewWarm();
          cameraPillEl.textContent = getStandbyPillText();
          resetIdleSleepTimer();
        }
      }

      function startLiveCamera(shouldDecodeImmediately) {
        if (isStartingCamera || !currentMode) return;
        if (!window.Html5Qrcode) {
          showCameraFallback('Scanner library failed to load.');
          return;
        }
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          showCameraFallback('Browser blocked live camera API. Ensure you opened the https:// URL and accepted the certificate.');
          return;
        }

        isStartingCamera = true;
        isCameraAsleep = false;
        sleepOverlayEl.style.display = 'none';
        fallbackCardEl.style.display = 'none';
        cameraPillEl.textContent = 'Starting HD rear camera...';
        updateTorchUi(false);

        if (!liveScanner) {
          liveScanner = new Html5Qrcode('reader', {
            formatsToSupport: supportedFormats,
            experimentalFeatures: { useBarCodeDetectorIfSupported: true },
            verbose: false
          });
        }

        const horizontalQrBox = function(viewfinderWidth, viewfinderHeight) {
          return {
            width: Math.max(200, Math.floor(viewfinderWidth * 0.80)),
            height: Math.max(90, Math.floor(viewfinderHeight * 0.30))
          };
        };

        liveScanner.start(
          { facingMode: 'environment' },
          {
            fps: 18,
            qrbox: horizontalQrBox,
            videoConstraints: hdVideoConstraints,
            disableFlip: false
          },
          function onScanSuccess(decodedText) {
            handleDetectedBarcode(decodedText, false);
          },
          function onScanFailure() {}
        ).then(function() {
          onCameraReady(shouldDecodeImmediately);
        }).catch(function() {
          liveScanner.start(
            { facingMode: 'environment' },
            {
              fps: 18,
              qrbox: horizontalQrBox,
              disableFlip: false
            },
            function onScanSuccess(decodedText) {
              handleDetectedBarcode(decodedText, false);
            },
            function onScanFailure() {}
          ).then(function() {
            onCameraReady(shouldDecodeImmediately);
          }).catch(function(err) {
            isStartingCamera = false;
            if (currentMode) {
              showCameraFallback('Could not start live rear camera (' + err + '). Please allow camera permission and tap "Retry Live Camera".');
            }
          });
        });
      }

      retryBtn.addEventListener('click', function() {
        ensureAudioContext();
        startLiveCamera(false);
      });

      snapInput.addEventListener('change', function(e) {
        const file = e.target.files && e.target.files[0];
        if (!file || !window.Html5Qrcode) return;
        const fileScanner = new Html5Qrcode('file-reader-hidden', {
          formatsToSupport: supportedFormats,
          verbose: false
        });
        fileScanner.scanFile(file, false)
          .then(function(decoded) {
            handleDetectedBarcode(decoded, true);
          })
          .catch(function() {
            alert('No barcode detected in photo. Try again with clearer focus.');
          })
          .finally(function() {
            snapInput.value = '';
          });
      });
    })();
  </script>
</body>
</html>`;
}

function handleHttpsRequest(req: IncomingMessage, res: ServerResponse): void {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/' || urlPath === '/scan') {
    const html = buildMobileScannerHtml();
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(html);
    return;
  }

  if (urlPath === '/vendor/html5-qrcode.min.js') {
    try {
      const script = getHtml5QrcodeScript();
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      });
      res.end(script);
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Failed to load barcode scanner library.');
    }
    return;
  }

  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, secure: true }));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found. Visit /scan on your mobile browser.');
}

interface IncomingWsMessage {
  type?: string;
  barcode?: unknown;
  payload?: unknown;
}

export async function startScannerServer(opts: StartScannerOptions): Promise<ScannerStatus> {
  callbacks = opts;

  if (httpsServer && wss && currentPort) {
    return getScannerStatus();
  }

  const localIp = detectLocalWifiIp();
  const tlsCreds = await getOrCreateTlsCredentials(localIp, opts.certCacheDir);

  const server = https.createServer(
    {
      key: tlsCreds.key,
      cert: tlsCreds.cert,
    },
    handleHttpsRequest
  );

  server.on('secureConnection', (tlsSocket: Socket) => {
    openSockets.add(tlsSocket);
    tlsSocket.on('close', () => {
      openSockets.delete(tlsSocket);
    });
  });

  server.on('connection', (rawSocket: Socket) => {
    openSockets.add(rawSocket);
    rawSocket.on('close', () => {
      openSockets.delete(rawSocket);
    });
  });

  const requestedPort = opts.port !== undefined ? opts.port : SCANNER_HTTPS_PORT;

  await new Promise<void>((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        reject(
          new Error(
            `Port ${requestedPort} is already in use. Close any other running scanner instance and try again.`
          )
        );
      } else {
        reject(err);
      }
    };
    server.once('error', onError);
    server.listen(requestedPort, '0.0.0.0', () => {
      server.removeListener('error', onError);
      resolve();
    });
  });

  const address = server.address();
  const port =
    typeof address === 'object' && address ? address.port : SCANNER_HTTPS_PORT;

  const wsServer = new WebSocketServer({
    server,
    path: '/ws',
  });

  wsServer.on('error', (err) => {
    console.error('[Scanner WSS Error]:', err);
  });

  wsServer.on('connection', (socket: WebSocket) => {
    emitStatusChange();

    socket.on('message', (rawData) => {
      let parsed: IncomingWsMessage;
      try {
        parsed = JSON.parse(String(rawData)) as IncomingWsMessage;
      } catch {
        return;
      }

      if (!parsed || typeof parsed.type !== 'string') return;

      // 1. Billing Mode Scan
      if (parsed.type === 'scan' && typeof parsed.barcode === 'string') {
        const cleanCode = parsed.barcode.trim();
        if (cleanCode.length > 0 && cleanCode.length <= 128) {
          callbacks?.onBarcode(cleanCode);
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'ack', barcode: cleanCode }));
          }
        }
        return;
      }

      // 2. Inventory Mode Lookup
      if (parsed.type === 'inventory:lookup' && typeof parsed.barcode === 'string') {
        const cleanCode = parsed.barcode.trim();
        if (!cleanCode || cleanCode.length > 128) {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(
              JSON.stringify({
                type: 'inventory:lookup:result',
                ok: false,
                barcode: cleanCode,
                error: 'Invalid barcode.',
              })
            );
          }
          return;
        }

        try {
          const product = callbacks?.onInventoryLookup
            ? callbacks.onInventoryLookup(cleanCode)
            : null;
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(
              JSON.stringify({
                type: 'inventory:lookup:result',
                ok: true,
                barcode: cleanCode,
                exists: Boolean(product),
                product,
              })
            );
          }
        } catch (err) {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(
              JSON.stringify({
                type: 'inventory:lookup:result',
                ok: false,
                barcode: cleanCode,
                error: err instanceof Error ? err.message : 'Database lookup failed.',
              })
            );
          }
        }
        return;
      }

      // 3. Inventory Mode Create / Update Product
      if (
        parsed.type === 'inventory:save' &&
        parsed.payload &&
        typeof parsed.payload === 'object'
      ) {
        try {
          if (!callbacks?.onInventorySave) {
            throw new Error('Inventory save handler is not configured.');
          }
          const result = callbacks.onInventorySave(parsed.payload as MobileInventorySavePayload);
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(
              JSON.stringify({
                type: 'inventory:save:result',
                ok: true,
                action: result.action,
                product: result.product,
              })
            );
          }
        } catch (err) {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(
              JSON.stringify({
                type: 'inventory:save:result',
                ok: false,
                error: err instanceof Error ? err.message : 'Failed to save product.',
              })
            );
          }
        }
      }
    });

    socket.on('close', () => {
      emitStatusChange();
    });

    socket.on('error', () => {
      emitStatusChange();
    });
  });

  httpsServer = server;
  wss = wsServer;
  currentIp = localIp;
  currentPort = port;
  currentUrl = `https://${currentIp}:${port}/scan`;

  const status = getScannerStatus();
  emitStatusChange();
  return status;
}

export async function stopScannerServer(): Promise<ScannerStatus> {
  const activeWss = wss;
  const activeServer = httpsServer;

  wss = null;
  httpsServer = null;
  currentIp = null;
  currentPort = null;
  currentUrl = null;

  if (activeWss) {
    for (const client of activeWss.clients) {
      try {
        client.close(1000, 'Scanner stopped');
        client.terminate();
      } catch {
        // ignore client close error
      }
    }
    await new Promise<void>((resolve) => {
      activeWss.close(() => resolve());
    });
  }

  for (const socket of openSockets) {
    try {
      socket.destroy();
    } catch {
      // ignore socket destroy error
    }
  }
  openSockets.clear();

  if (activeServer) {
    await new Promise<void>((resolve) => {
      activeServer.close(() => resolve());
    });
  }

  const status = getScannerStatus();
  emitStatusChange();
  return status;
}
