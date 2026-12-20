import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Smartphone,
  Wifi,
  Copy,
  Check,
  X,
  ShieldAlert,
  Power,
  Barcode,
} from 'lucide-react';
import type { ScannerStatus } from '../types/pos';

interface PhoneScannerModalProps {
  status: ScannerStatus;
  lastScannedBarcode: string | null;
  onClosePanel: () => void;
  onTurnOffScanner: () => void;
}

export default function PhoneScannerModal({
  status,
  lastScannedBarcode,
  onClosePanel,
  onTurnOffScanner,
}: PhoneScannerModalProps) {
  const [copied, setCopied] = useState(false);

  if (!status.running || !status.url) return null;

  const isConnected = status.connectedClients > 0;

  const handleCopyUrl = async () => {
    if (!status.url) return;
    try {
      await navigator.clipboard.writeText(status.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard restriction
    }
  };

  return (
    <div className="no-print fixed inset-0 z-40 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-md bg-zinc-900 border border-zinc-700 rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-zinc-800/80 border-b border-zinc-700/80">
          <div className="flex items-center gap-2.5">
            <Smartphone className="w-4 h-4 text-blue-400" />
            <h3 className="font-semibold text-sm text-zinc-100">
              Wireless Live Camera Scanner
            </h3>
          </div>
          <button
            type="button"
            onClick={onClosePanel}
            className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-700/60 transition-colors"
            title="Keep running in background"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs">
          {/* Connection Status Bar */}
          <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-zinc-800/70 border border-zinc-700/70">
            <span className="flex items-center gap-2 text-zinc-300 font-medium">
              <Wifi className="w-3.5 h-3.5 text-zinc-400" />
              Connection Status
            </span>

            {isConnected ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-950/60 text-emerald-300 border border-emerald-800/60">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                Connected ({status.connectedClients})
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-medium bg-amber-950/60 text-amber-300/90 border border-amber-800/50">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                Waiting for phone...
              </span>
            )}
          </div>

          {/* QR Code */}
          <div className="flex flex-col items-center justify-center py-2 space-y-2.5">
            <div className="p-3 bg-white rounded-xl shadow-sm">
              <QRCodeSVG value={status.url} size={176} level="M" />
            </div>
            <p className="text-[11px] text-zinc-400 text-center">
              Connect your phone to the same Wi-Fi network and scan this QR code for continuous live
              barcode scanning
            </p>
          </div>

          {/* Local Wi-Fi HTTPS URL Copy Box */}
          <div className="space-y-1">
            <div className="text-[11px] text-zinc-400 font-medium">
              Local HTTPS Scanner URL (Self-Signed)
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 px-3 py-2 rounded-lg bg-zinc-800/90 border border-zinc-700 font-mono text-xs text-zinc-100 select-all truncate">
                {status.url}
              </code>
              <button
                type="button"
                onClick={() => void handleCopyUrl()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-200 font-medium transition-colors shrink-0"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-zinc-400" />
                    Copy
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Live Last Scanned Feedback */}
          {lastScannedBarcode && (
            <div className="flex items-center justify-between px-3.5 py-2 rounded-lg bg-zinc-800/60 border border-zinc-700/70">
              <span className="flex items-center gap-1.5 text-zinc-400">
                <Barcode className="w-3.5 h-3.5 text-blue-400" />
                Last Phone Scan:
              </span>
              <span className="font-mono font-semibold text-zinc-100">{lastScannedBarcode}</span>
            </div>
          )}

          {/* Self-Signed HTTPS Certificate Note */}
          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-zinc-800/50 border border-zinc-700/60 text-[11px] text-zinc-400 leading-relaxed">
            <ShieldAlert className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-zinc-300">First-Time HTTPS Prompt:</span> Uses a
              local self-signed HTTPS certificate so Chrome &amp; Safari allow live camera access on
              Wi-Fi. On first open, tap{' '}
              <span className="text-zinc-200 font-medium">Advanced → Proceed / Visit Website</span>,
              then allow camera permission.
            </div>
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-between gap-2.5 pt-2 border-t border-zinc-800">
            <button
              type="button"
              onClick={onTurnOffScanner}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-rose-950/60 text-zinc-300 hover:text-rose-300 border border-zinc-700 hover:border-rose-800/60 font-medium transition-colors"
            >
              <Power className="w-3.5 h-3.5" />
              Turn Off
            </button>

            <button
              type="button"
              onClick={onClosePanel}
              className="flex-1 py-2 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold transition-colors"
            >
              Keep Active &amp; Continue Billing
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
