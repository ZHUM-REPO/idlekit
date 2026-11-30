import type { MarketSettings, Wallet } from "./types";

// Numbers, money, dates and times are written by formatters that are made
// once and kept. `toLocaleString` with options makes a new one on every
// call, which takes 50 to 200 microseconds where writing with a kept one
// takes about one: a table of a thousand prices is some thousands of such
// calls every time anything on the page changes. What is written is the
// same either way.

let grouped: Intl.NumberFormat | undefined;
/** A whole number as this PC writes them: "12,345". What `n.toLocaleString()` gives. */
export function numberText(n: number): string {
  return (grouped ??= new Intl.NumberFormat()).format(n);
}

let twoDecimals: Intl.NumberFormat | undefined;
/** `null` for a currency the formatter doesn't know. */
const currencyFormats = new Map<string, Intl.NumberFormat | null>();
function currencyFormat(code: string): Intl.NumberFormat | null {
  let format = currencyFormats.get(code);
  if (format === undefined) {
    try {
      format = new Intl.NumberFormat(undefined, { style: "currency", currency: code });
    } catch {
      format = null;
    }
    currencyFormats.set(code, format);
  }
  return format;
}

const dateFormats = new Map<string, Intl.DateTimeFormat>();
let zone = "";
let zoneReadAt = 0;
/**
 * A moment (in milliseconds) as a date or a time of day, in this PC's
 * language and time zone: what `toLocaleString([], options)` gives, from a
 * formatter kept under `kind`. A formatter keeps the time zone it was made
 * in, so the kept ones are dropped when the PC's time zone changes (looked
 * at twice a minute at most).
 */
export function localDate(kind: string, options: Intl.DateTimeFormatOptions, ms: number): string {
  const date = new Date(ms);
  // What toLocaleString answers for no date at all; a formatter throws instead.
  if (Number.isNaN(date.getTime())) return "Invalid Date";
  const now = Date.now();
  if (now - zoneReadAt > 30_000 || now < zoneReadAt) {
    zoneReadAt = now;
    const current = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (current !== zone) {
      zone = current;
      dateFormats.clear();
    }
  }
  let format = dateFormats.get(kind);
  if (!format) {
    format = new Intl.DateTimeFormat([], options);
    dateFormats.set(kind, format);
  }
  return format.format(date);
}

export function hoursText(minutes: number): string {
  if (minutes <= 0) return "Never played";
  const h = minutes / 60;
  if (h < 1) return `${minutes} min`;
  return `${h >= 100 ? numberText(Math.round(h)) : h.toFixed(1)} h`;
}

export function hoursFromFloat(h: number): string {
  if (h <= 0) return "0 h";
  return `${h >= 100 ? numberText(Math.round(h)) : h.toFixed(1)} h`;
}

/** Elapsed time as h:mm:ss (hours can exceed 99). */
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function until(ts: number, now = Date.now()): string {
  const d = Math.max(0, ts - now);
  const m = Math.floor(d / 60_000);
  const s = Math.floor((d % 60_000) / 1000);
  if (m >= 60) return `${Math.floor(m / 60)} h ${m % 60} min`;
  if (m > 0) return `${m} min ${s.toString().padStart(2, "0")} s`;
  return `${s} s`;
}

export function timeOfDay(ts: number): string {
  return localDate("time", { hour: "2-digit", minute: "2-digit", second: "2-digit" }, ts);
}

/** The time of day without its seconds: "9:14 PM". */
export function clockTime(ts: number): string {
  return localDate("clock", { hour: "numeric", minute: "2-digit" }, ts);
}

/** A time of day kept as "18:00", as this PC writes times: "6:00 PM", or "18:00". */
export function timeText(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return hhmm;
  const at = new Date();
  at.setHours(Number(m[1]), Number(m[2]), 0, 0);
  return clockTime(at.getTime());
}

export function dateText(unixSeconds: number): string {
  if (!unixSeconds) return "";
  return localDate("day", { year: "numeric", month: "short", day: "numeric" }, unixSeconds * 1000);
}

/** A day and the time on it, from seconds: "Nov 26, 09:14 PM". */
export function dayAndTime(unixSeconds: number): string {
  return localDate("dayTime", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }, unixSeconds * 1000);
}

/** A US-dollar wallet: what is assumed until Steam has said otherwise. */
export const US_DOLLAR_WALLET: Wallet = {
  currency: 1,
  steamPercent: 0.05,
  steamMinimum: 1,
  feeBase: 0,
  publisherPercent: 0.1,
  increment: 1,
  marketMinimum: 1,
};

/** Mirror of the Rust fee math: what a buyer pays for you to receive this much. */
export function buyerPays(seller: number, w: Wallet): number {
  if (seller <= 0) return 0;
  const steam = Math.floor(Math.max(seller * w.steamPercent, w.steamMinimum) + w.feeBase);
  const publisher = w.publisherPercent > 0 ? Math.floor(Math.max(seller * w.publisherPercent, 1)) : 0;
  return seller + steam + publisher;
}

/** Mirror of the Rust fee math: the most you receive for a buyer price. */
export function sellerReceives(buyer: number, w: Wallet): number {
  if (buyer < buyerPays(Math.max(w.marketMinimum, 1), w)) return 0;
  let s = Math.floor(Math.max(0, buyer - w.feeBase) / (1 + w.steamPercent + w.publisherPercent)) + 2;
  while (s > 0 && buyerPays(s, w) > buyer) s--;
  return s;
}

/** A price step: at least one increment, and a whole number of them. */
function step(cents: number, w: Wallet): number {
  const inc = Math.max(1, w.increment);
  return Math.ceil(Math.max(1, cents) / inc) * inc;
}

/**
 * Mirror of the Rust `suggest_price`: what to ask a buyer to pay, by the
 * settings' strategy and limits, from the order book. Never below the lowest
 * price the market takes, nor at or under a buyer's standing offer (unless
 * the strategy is to go just over it).
 */
export function suggestPrice(w: Wallet, lowest: number | null, highest: number | null, s: MarketSettings): number | null {
  const floor = buyerPays(Math.max(w.marketMinimum, 1), w);
  const undercut = s.undercutCents;
  const byStrategy =
    s.strategy === "matchLowest"
      ? lowest
      : s.strategy === "aboveHighestBuy"
        ? highest === null
          ? null
          : highest + step(undercut, w)
        : lowest === null
          ? null
          : undercut === 0
            ? lowest
            : Math.max(0, lowest - step(undercut, w));
  const base = byStrategy ?? lowest ?? (highest === null ? null : highest + step(1, w));
  if (base === null) return null;
  let p = Math.max(base, floor);
  if (s.minPriceCents > 0) p = Math.max(p, s.minPriceCents);
  if (s.maxPriceCents > 0) p = Math.min(p, s.maxPriceCents);
  if (highest !== null && s.strategy !== "aboveHighestBuy" && p <= highest) p = highest + step(1, w);
  return Math.max(p, floor);
}

/**
 * A number typed by hand, as it stands: digits, with a "." or "," before the
 * decimals where `decimals` allows any. Null for anything else. `Number()`
 * alone takes "0x10" for 16, "1e3" for 1000 and " " for 0.
 */
export function typedNumber(text: string, decimals: number, signed = false): number | null {
  const t = text.trim();
  const whole = signed ? "[+-]?\\d+" : "\\d+";
  const pattern = decimals > 0 ? `^(?:${whole}(?:[.,]\\d{0,${decimals}})?|${signed ? "[+-]?" : ""}[.,]\\d{1,${decimals}})$` : `^${whole}$`;
  if (!new RegExp(pattern).test(t)) return null;
  const n = Number(t.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/**
 * The AppID in what was typed where one is asked for: the number itself, or
 * the one in a game's store, community hub or SteamDB address
 * (".../app/1145360/Hades_II/"). Null when there is none.
 */
export function appIdFrom(text: string): number | null {
  const t = text.trim();
  const digits = /^\d+$/.test(t) ? t : (/(?:^|\/)app\/(\d+)(?:[/?#]|$)/.exec(t)?.[1] ?? null);
  if (digits === null || digits.length > 10) return null;
  const id = Number(digits);
  return id > 0 && id <= 0xffff_ffff ? id : null;
}

// Steam's currency ids -> ISO 4217 codes, as Valve numbers them (Steamworks, "Supported Currencies").
const STEAM_CURRENCIES: Record<number, string> = {
  1: "USD", 2: "GBP", 3: "EUR", 4: "CHF", 5: "RUB", 6: "PLN", 7: "BRL", 8: "JPY", 9: "NOK", 10: "IDR",
  11: "MYR", 12: "PHP", 13: "SGD", 14: "THB", 15: "VND", 16: "KRW", 17: "TRY", 18: "UAH", 19: "MXN",
  20: "CAD", 21: "AUD", 22: "NZD", 23: "CNY", 24: "INR", 25: "CLP", 26: "PEN", 27: "COP", 28: "ZAR",
  29: "HKD", 30: "TWD", 31: "SAR", 32: "AED", 33: "SEK", 34: "ARS", 35: "ILS", 36: "BYN", 37: "KZT",
  38: "KWD", 39: "QAR", 40: "CRC", 41: "UYU", 42: "BGN", 43: "HRK", 44: "CZK", 45: "DKK", 46: "HUF", 47: "RON",
};

/** A Steam currency's three letters ("SAR"); "currency 99" for one it doesn't know, never another currency's name. */
export function currencyCode(currency: number): string {
  return STEAM_CURRENCIES[currency] ?? `currency ${currency}`;
}

/**
 * Minor units -> localized money string in the Steam wallet's currency. An
 * amount in a currency the table doesn't know is written as a plain number
 * with the currency's id: calling it dollars would be saying something
 * that isn't known.
 */
export function money(cents: number | null | undefined, currency = 1): string {
  if (cents == null) return "—";
  const code = STEAM_CURRENCIES[currency];
  const plain = () => (twoDecimals ??= new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })).format(cents / 100);
  if (!code) return `${plain()} (currency ${currency})`;
  const format = currencyFormat(code);
  return format ? format.format(cents / 100) : `${code} ${plain()}`;
}

export function personaLabel(state: number): string {
  return ({ 0: "Offline", 1: "Online", 2: "Busy", 3: "Away", 4: "Snooze", 7: "Invisible" } as Record<number, string>)[state] ?? "Online";
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${numberText(n)} ${n === 1 ? one : many}`;
}
