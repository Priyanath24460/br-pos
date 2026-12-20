const CURRENCY_KEY = 'br_pos_currency_symbol';

export function getStoredCurrency(): string {
  try {
    return localStorage.getItem(CURRENCY_KEY) || '$';
  } catch {
    return '$';
  }
}

export function setStoredCurrency(symbol: string): void {
  try {
    localStorage.setItem(CURRENCY_KEY, symbol);
  } catch {
    // ignore storage restrictions
  }
}

export function formatMoney(amount: number | string | null | undefined, currency = '$'): string {
  const num = Number(amount ?? 0);
  const safeNum = Number.isFinite(num) ? num : 0;
  const formatted = safeNum.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return currency.length > 1 ? `${currency} ${formatted}` : `${currency}${formatted}`;
}

export function getLocalTodayISO(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function getLocalMonthISO(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${yyyy}-${mm}`;
}

export function formatDateTime(dtString?: string | null): string {
  if (!dtString) return '-';
  const normalized = String(dtString).replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return dtString;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
