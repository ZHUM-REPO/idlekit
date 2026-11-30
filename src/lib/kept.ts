// What a page remembers about how it was left.
//
// Only the page being looked at exists: opening another page throws it away,
// and coming back builds it afresh. So a choice made on a page has to be kept
// somewhere else, or it is gone on the way back.
//
//   useKept  - until IdleKit closes: search text and other passing choices
//   useView  - across restarts too, saved with the settings: filters, sort, tabs
import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "./store";
import type { ViewSettings } from "./types";

const kept = new Map<string, unknown>();
/** The pages showing each kept value, told when it is set from outside them. */
const showing = new Map<string, Set<(value: unknown) => void>>();

/**
 * Sets a kept value from outside its page: the top bar's Unlocker opens the
 * Achievements page on its Unlocker tab. A page showing it now changes too.
 */
export function keep<T>(key: string, value: T) {
  kept.set(key, value);
  showing.get(key)?.forEach((show) => show(value));
}

/**
 * Like useState, but the value is there again the next time the page is opened, until IdleKit closes.
 * A key that changes while the page stays open (one per account, say) brings what was kept under the
 * new key: never what the last one held.
 */
export function useKept<T>(key: string, initial: T): [T, (next: T | ((prev: T) => T)) => void] {
  const first = useRef(initial);
  first.current = initial;
  const [held, setHeld] = useState<{ key: string; value: T }>(() => ({ key, value: kept.has(key) ? (kept.get(key) as T) : initial }));
  let now = held;
  if (held.key !== key) {
    now = { key, value: kept.has(key) ? (kept.get(key) as T) : initial };
    setHeld(now);
  }
  useEffect(() => {
    const show = (value: unknown) => setHeld({ key, value: value as T });
    let shown = showing.get(key);
    if (!shown) showing.set(key, (shown = new Set()));
    shown.add(show);
    return () => {
      shown.delete(show);
    };
  }, [key]);
  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      // Kept at once, from what is kept now: an answer that arrives after the page was left, or for
      // a key no longer shown, is still there the next time, and doesn't show under another key.
      const before = kept.has(key) ? (kept.get(key) as T) : first.current;
      const value = typeof next === "function" ? (next as (prev: T) => T)(before) : next;
      kept.set(key, value);
      setHeld((prev) => (prev.key === key ? { key, value } : prev));
    },
    [key],
  );
  return [now.value, set];
}

/** What each saved choice may be; the first is what a page starts with. */
export const VIEW_CHOICES = {
  libraryFilter: ["all", "favorites", "idling", "unplayed", "manual"],
  librarySort: ["name", "playtime", "recent"],
  marketTab: ["inventory", "listings"],
  marketFilter: ["all", "card", "foil", "emoticon", "background", "booster", "gems", "other"],
  marketSort: [
    "none",
    "owned-asc",
    "owned-desc",
    "sell-asc",
    "sell-desc",
    "lowest-asc",
    "lowest-desc",
    "highest-asc",
    "highest-desc",
    "buyer-asc",
    "buyer-desc",
    "receive-asc",
    "receive-desc",
  ],
  logsLevel: ["all", "problems", "debug"],
} as const satisfies { [K in keyof ViewSettings]: readonly ViewSettings[K][] };

export const DEFAULT_VIEWS = Object.fromEntries(
  Object.entries(VIEW_CHOICES).map(([name, choices]) => [name, choices[0]]),
) as unknown as ViewSettings;

/** A saved choice as read from the settings: anything unknown counts as the default. */
export function readView<K extends keyof ViewSettings>(views: Partial<ViewSettings> | undefined, name: K): ViewSettings[K] {
  const saved = views?.[name];
  const choices = VIEW_CHOICES[name] as unknown as readonly ViewSettings[K][];
  return saved !== undefined && choices.includes(saved) ? saved : choices[0];
}

/** A page's choice that is saved with the settings, so it is the same after a restart. */
export function useView<K extends keyof ViewSettings>(name: K): [ViewSettings[K], (next: ViewSettings[K]) => void] {
  const value = useApp((s) => readView(s.settings?.views, name));
  const set = useCallback(
    (next: ViewSettings[K]) => {
      const { settings, saveSettings } = useApp.getState();
      if (!settings || readView(settings.views, name) === next) return;
      void saveSettings({ views: { ...DEFAULT_VIEWS, ...settings.views, [name]: next } });
    },
    [name],
  );
  return [value, set];
}
