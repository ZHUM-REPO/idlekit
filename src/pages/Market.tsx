import { ArrowDown, ArrowUp, ArrowUpDown, RefreshCw, Search, Tag, Trash } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Callout, Empty, Modal, PageHeader, Pill, Select, Tabs, TextInput, cx, inputClass } from "../components/ui";
import { api } from "../lib/api";
import { HiddenNotice } from "../components/HiddenNotice";
import { MoreRows, useRowLimit } from "../components/MoreRows";
import { money, plural, sellerReceives, suggestPrice, timeOfDay, typedNumber } from "../lib/format";
import { useAppIds, useHiding } from "../lib/hidden";
import { useKept, useView } from "../lib/kept";
import { useMarket, useMarketStore, waiting } from "../lib/market";
import { useActiveAccount, useApp, useEnsureGames } from "../lib/store";
import type { Account, InvItem, MarketSettings, MarketSortColumn, PriceInfo, ViewSettings, Wallet } from "../lib/types";

const CLASS_LABEL: Record<InvItem["class"], string> = {
  card: "Trading card",
  foil: "Foil card",
  emoticon: "Emoticon",
  background: "Background",
  booster: "Booster pack",
  gems: "Gems",
  other: "Other",
};

export function MarketPage() {
  const account = useActiveAccount();
  const [tab, setTab] = useView("marketTab");
  const go = useApp((s) => s.go);
  const steamId = account?.steamId;
  const noWeb = !account || (!account.hasToken && !account.hasCookie);
  // With a web session, the inventory and the listings load by themselves,
  // once while IdleKit runs; Refresh asks again.
  useEffect(() => {
    if (steamId && !noWeb) useMarketStore.getState().loadByItself(steamId);
  }, [steamId, noWeb]);
  if (!account) return null;
  return (
    <div className="pb-10">
      <PageHeader
        title="Market"
        sub="Sell trading cards, emoticons, backgrounds and booster packs from your Steam inventory, priced from the live order book."
      />
      {noWeb ? (
        <Callout tone="run">
          <div className="font-medium">The market needs a web session for this account</div>
          <div className="mt-1 text-muted">Sign in with a QR code or password, or paste a steamLoginSecure cookie, from Accounts.</div>
          <div className="mt-3">
            <Button size="sm" onClick={() => go("accounts")}>
              Set up web session
            </Button>
          </div>
        </Callout>
      ) : (
        <>
          <div className="mb-5">
            <Tabs
              value={tab}
              onChange={setTab}
              tabs={[
                { value: "inventory", label: "Inventory" },
                { value: "listings", label: "My listings" },
              ]}
            />
          </div>
          {/* Each account starts afresh: a price typed for one account's item is not one for another account's item of the same name. */}
          {tab === "inventory" ? <Inventory key={account.steamId} account={account} /> : <Listings key={account.steamId} account={account} />}
        </>
      )}
    </div>
  );
}

function ProgressBar() {
  const p = useApp((s) => s.marketProgress);
  if (!p) return null;
  return (
    <div className="mb-4 flex items-center gap-4 rounded-lg border border-line bg-panel px-4 py-3">
      <span className="lamp on" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px]">{p.message}</div>
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-well">
          <div className="h-full bg-run transition-[width]" style={{ width: `${(p.done / Math.max(1, p.total)) * 100}%` }} />
        </div>
      </div>
      <span className="num text-[13px] text-muted">
        {p.done} of {p.total}
      </span>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          // The bar goes at once; the task stops after the request it is on.
          useApp.setState({ marketProgress: null });
          if (p.task === "prices") useMarketStore.getState().holdAutoPricing();
          void api.marketCancel();
        }}
      >
        Cancel
      </Button>
    </div>
  );
}

/** Steam's own app id: gems, sale cards and the like belong to no game. */
const STEAM_ITSELF = 753;

/**
 * The game an inventory item comes from. Steam names community items
 * "<the game's app id>-<item name>"; 0 when the name doesn't say.
 */
function gameOf(item: InvItem): number {
  const id = Number(/^(\d+)-/.exec(item.marketHashName)?.[1] ?? 0);
  return id === STEAM_ITSELF ? 0 : id;
}

/**
 * The box at the head of the checkbox column. It ticks every item the table
 * shows, or, when they are all ticked, unticks them; items picked under
 * another filter or search stay as they are. Half-ticked while only some of
 * the items shown are.
 */
function SelectAllBox({
  ids,
  selected,
  onChange,
}: {
  ids: string[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const box = useRef<HTMLInputElement>(null);
  const ticked = ids.filter((id) => selected.has(id)).length;
  const all = ids.length > 0 && ticked === ids.length;
  const some = ticked > 0 && !all;
  // "Half-ticked" exists only as a property, not as an attribute React can set.
  useEffect(() => {
    if (box.current) box.current.indeterminate = some;
  }, [some]);
  return (
    <input
      ref={box}
      type="checkbox"
      checked={all}
      disabled={ids.length === 0}
      onChange={() => {
        const next = new Set(selected);
        for (const id of ids) {
          if (all) next.delete(id);
          else next.add(id);
        }
        onChange(next);
      }}
      aria-label={all ? "Unselect all items shown" : "Select all items shown"}
      title={all ? "Unselect all" : "Select all"}
      className="block size-4 accent-[var(--ink)]"
    />
  );
}

type MarketSort = ViewSettings["marketSort"];

/** What a click on a column's head does next: lowest first, then highest first, then back to the inventory's order. */
function nextSort(sort: MarketSort, column: MarketSortColumn): MarketSort {
  if (sort === `${column}-asc`) return `${column}-desc`;
  if (sort === `${column}-desc`) return "none";
  return `${column}-asc`;
}

/** A column head that sorts the items by the column. */
function SortHead({
  column,
  label,
  sort,
  onSort,
  className,
}: {
  column: MarketSortColumn;
  label: string;
  sort: MarketSort;
  onSort: (next: MarketSort) => void;
  className?: string;
}) {
  const way = sort === `${column}-asc` ? "asc" : sort === `${column}-desc` ? "desc" : null;
  const Icon = way === "asc" ? ArrowUp : way === "desc" ? ArrowDown : ArrowUpDown;
  const hint =
    way === "asc"
      ? "Lowest first. Click for highest first."
      : way === "desc"
        ? "Highest first. Click to stop sorting."
        : `Sort by ${label.toLowerCase()}, lowest first`;
  return (
    <th
      className={cx("py-2.5 text-right font-normal", className)}
      aria-sort={way === "asc" ? "ascending" : way === "desc" ? "descending" : undefined}
    >
      <button
        type="button"
        onClick={() => onSort(nextSort(sort, column))}
        title={hint}
        className={cx("group inline-flex items-center gap-1 rounded-sm hover:text-ink", way && "text-ink")}
      >
        <Icon size={12} aria-hidden="true" className={cx(!way && "opacity-0 group-hover:opacity-70 group-focus-visible:opacity-70")} />
        {label}
      </button>
    </th>
  );
}

/** A price typed in a Buyer pays box, in minor units: `undefined` when nothing is typed, `null` when what is typed isn't a price. */
function typedCents(text: string | undefined): number | null | undefined {
  if (text === undefined || text.trim() === "") return undefined;
  // Digits with up to two decimals, and nothing else: not "0x10" (16) or "1e3" (1000).
  const typed = typedNumber(text, 2);
  const v = typed === null ? NaN : Math.round(typed * 100);
  // No more than a listing's price can be written in (32 bits of minor units).
  return Number.isFinite(v) && v > 0 && v < 4e9 ? v : null;
}

/**
 * One item's row. A row is drawn again only when something of its own
 * changes (its price arriving, its tick, a number typed in it): with a
 * thousand items, one price coming in is one row's work, not a thousand's.
 */
const ItemRow = memo(function ItemRow({
  item: i,
  p,
  selected: sel,
  qty,
  typed,
  checking,
  wallet,
  walletKnown,
  market,
  onToggle,
  onQty,
  onPrice,
}: {
  item: InvItem;
  p: PriceInfo | undefined;
  selected: boolean;
  /** How many of it to sell. */
  qty: number;
  /** What is typed in its Buyer pays box, if anything. */
  typed: string | undefined;
  checking: boolean;
  wallet: Wallet;
  walletKnown: boolean;
  market: MarketSettings;
  onToggle: (name: string) => void;
  onQty: (item: InvItem, typed: string) => void;
  onPrice: (name: string, typed: string) => void;
}) {
  const currency = wallet.currency;
  // The price to ask, as typed; else by the strategy in the settings, so a change there shows at once.
  const ask = p ? suggestPrice(wallet, p.lowestSell, p.highestBuy, market) : null;
  const own = typedCents(typed);
  const each = own !== undefined ? own : ask;
  // No price yet: on its way while prices are being checked.
  const none = !p && checking ? "…" : "—";
  const about = p
    ? (p.problem ??
      (p.lowestSell === null && p.highestBuy === null
        ? "Nobody is selling or buying this right now"
        : `Checked at ${timeOfDay(p.checkedAt)}`))
    : checking
      ? "Its price is on the way"
      : undefined;
  // The price came from the market's search, which tells no
  // buy orders: those take a request of the item's own.
  const noOffers = !!p && waiting(p);
  const aboutOffers = noOffers
    ? checking
      ? "Its buy orders are on the way"
      : "Its buy orders haven't been read yet"
    : p && !p.problem && p.offersAt < p.checkedAt
      ? `Buy orders as read at ${timeOfDay(p.offersAt)}`
      : about;
  return (
    <tr className={cx("border-t border-line first:border-t-0", sel && "bg-raised/50")}>
      <td className="px-4 py-2">
        <input
          type="checkbox"
          checked={sel}
          onChange={() => onToggle(i.marketHashName)}
          aria-label={`Select ${i.name}`}
          className="size-4 accent-[var(--ink)]"
        />
      </td>
      <td className="py-2">
        <div className="flex items-center gap-3">
          {i.iconUrl ? (
            <img src={i.iconUrl} alt="" loading="lazy" decoding="async" className="size-9 flex-none rounded bg-well object-contain" />
          ) : (
            <span className="size-9 flex-none rounded bg-well" aria-hidden="true" />
          )}
          <div className="min-w-0">
            <div className="truncate">{i.name}</div>
            <div className="truncate text-[12px] text-faint">
              {CLASS_LABEL[i.class]}
              {i.game ? `, ${i.game}` : ""}
            </div>
          </div>
        </div>
      </td>
      <td className="num px-3 py-2 text-right text-muted">{i.count}</td>
      <td className="px-3 py-2 text-right">
        <input
          aria-label={`How many ${i.name} to sell`}
          type="number"
          min={0}
          max={i.count}
          value={qty}
          onChange={(e) => onQty(i, e.target.value)}
          className={cx(inputClass, "num h-7.5 w-16 text-right")}
        />
      </td>
      <td className="num px-3 py-2 text-right text-muted" title={about}>
        {p ? money(p.lowestSell, currency) : none}
      </td>
      <td className="num px-3 py-2 text-right text-muted" title={aboutOffers}>
        {noOffers ? (checking ? "…" : "—") : p ? money(p.highestBuy, currency) : none}
      </td>
      <td className="px-3 py-2 text-right">
        <input
          aria-label={`Price for ${i.name}`}
          inputMode="decimal"
          placeholder={ask ? (ask / 100).toFixed(2) : none === "…" ? "…" : "0.00"}
          value={typed ?? ""}
          onChange={(e) => onPrice(i.marketHashName, e.target.value)}
          className={cx(inputClass, "num h-7.5 w-20 text-right")}
        />
      </td>
      <td className="num px-4 py-2 text-right" title={each && !walletKnown ? "Your wallet's currency isn't known yet" : undefined}>
        {each ? (walletKnown ? money(sellerReceives(each, wallet), currency) : "—") : none}
      </td>
    </tr>
  );
});

function Inventory({ account }: { account: Account }) {
  const run = useApp((s) => s.run);
  const settings = useApp((s) => s.settings)!;
  const market = settings.market;
  const checking = useApp((s) => s.marketProgress?.task === "prices");
  const { items, itemsLoading: loading, prices, wallet, walletKnown } = useMarket(account.steamId);
  const currency = wallet.currency;
  const [qty, setQty] = useState<Record<string, number>>({});
  const [price, setPrice] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useView("marketFilter");
  const [sort, setSort] = useView("marketSort");
  const [query, setQuery] = useKept("market.query", "");
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  // While a number is typed in the table, the rows stay where they are, and
  // sort again once it is done.
  const [typing, setTyping] = useState(false);

  const load = () => useMarketStore.getState().loadInventory(account.steamId);
  // A fresh inventory starts with nothing selected.
  useEffect(() => setSelected(new Set()), [items]);

  // "Hide NSFW games" goes by the game each item comes from.
  const itemGames = useMemo(() => items?.map(gameOf).filter((id) => id > 0), [items]);
  const hiding = useHiding(itemGames);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (items ?? []).filter(
      (i) =>
        i.marketable &&
        !(gameOf(i) > 0 && hiding.hides(gameOf(i))) &&
        (filter === "all" || i.class === filter) &&
        (!q || i.name.toLowerCase().includes(q) || i.game.toLowerCase().includes(q)),
    );
  }, [items, filter, query, hiding]);

  const lastOrder = useRef<string[]>([]);
  const sorted = useMemo(() => {
    if (sort === "none") return shown;
    if (typing && lastOrder.current.length > 0) {
      const at = new Map(lastOrder.current.map((name, k) => [name, k]));
      const end = Number.MAX_SAFE_INTEGER;
      return [...shown].sort((a, b) => (at.get(a.marketHashName) ?? end) - (at.get(b.marketHashName) ?? end));
    }
    const [column, way] = sort.split("-") as [MarketSortColumn, "asc" | "desc"];
    const buyer = (i: InvItem) => {
      const typed = typedCents(price[i.marketHashName]);
      const p = prices[i.marketHashName];
      return typed !== undefined ? typed : p ? suggestPrice(wallet, p.lowestSell, p.highestBuy, market) : null;
    };
    const value = (i: InvItem): number | null => {
      switch (column) {
        case "owned":
          return i.count;
        case "sell":
          return qty[i.marketHashName] ?? i.count;
        case "lowest":
          return prices[i.marketHashName]?.lowestSell ?? null;
        case "highest":
          return prices[i.marketHashName]?.highestBuy ?? null;
        case "buyer":
          return buyer(i);
        case "receive": {
          const each = buyer(i);
          return each ? sellerReceives(each, wallet) : null;
        }
      }
    };
    // Items with nothing to sort by go last, either way; ties keep the inventory's order.
    const keyed = shown.map((i) => [i, value(i)] as const);
    keyed.sort(([, a], [, b]) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : way === "asc" ? a - b : b - a));
    return keyed.map(([i]) => i);
  }, [shown, sort, typing, prices, wallet, qty, price, market]);
  useEffect(() => {
    lastOrder.current = sorted.map((i) => i.marketHashName);
  }, [sorted]);
  // A long table is drawn a part at a time (see MoreRows); another search, filter or sort starts at its top.
  const [limit, showMore] = useRowLimit(`${filter}|${query.trim().toLowerCase()}|${sort}`);

  // What to price, in order: the items shown, as the table has them, then
  // the rest (not those of games that are hidden). The ticked ones go
  // along by name: their buy orders are read before any other's.
  const priceOrder = useMemo(() => {
    const first = sorted.map((i) => i.marketHashName);
    const shownNow = new Set(first);
    const rest = (items ?? [])
      .filter((i) => i.marketable && !shownNow.has(i.marketHashName) && !(hiding.on && hiding.labelled(gameOf(i))))
      .map((i) => i.marketHashName);
    return [...first, ...rest];
  }, [sorted, items, hiding]);
  const priceOrderNow = useRef(priceOrder);
  const shownNow = useRef<string[]>([]);
  const tickedNow = useRef<string[]>([]);
  useEffect(() => {
    priceOrderNow.current = priceOrder;
    shownNow.current = sorted.map((i) => i.marketHashName);
    tickedNow.current = priceOrder.filter((name) => selected.has(name));
  }, [priceOrder, sorted, selected]);

  // Prices check by themselves once the inventory is here, and again once
  // they are an hour old while the page stays open (not while the window is
  // hidden in the tray).
  useEffect(() => {
    if (!items) return;
    const check = () => {
      if (document.visibilityState === "hidden") return;
      const underWay = useApp.getState().marketProgress?.task === "prices";
      useMarketStore.getState().priceByItself(account.steamId, items, priceOrderNow.current, underWay, tickedNow.current);
    };
    check();
    const id = setInterval(check, 60_000);
    return () => clearInterval(id);
  }, [items, account.steamId]);

  // While prices are being checked, a new search, filter or sort puts the
  // items it shows first, when some of them have no price yet.
  const view = `${filter}|${query.trim().toLowerCase()}|${sort}`;
  const viewChecked = useRef(view);
  useEffect(() => {
    if (!checking) {
      viewChecked.current = view;
      return;
    }
    if (view === viewChecked.current) return;
    const id = setTimeout(() => {
      viewChecked.current = view;
      const kept = useMarketStore.getState().byAccount[account.steamId]?.prices ?? {};
      if (shownNow.current.some((name) => waiting(kept[name]))) {
        void useMarketStore.getState().checkPrices(account.steamId, priceOrderNow.current, [], tickedNow.current);
      }
    }, 700);
    return () => clearTimeout(id);
  }, [view, checking, account.steamId]);

  // And so does ticking items that still wait for their price or their buy
  // orders: they go first. Once for each newly ticked one, not again as
  // their answers come in or when a tick is taken away.
  const tickedWaiting = useMemo(
    () => [...selected].filter((name) => waiting(prices[name])).sort().join("\n"),
    [selected, prices],
  );
  const putFirst = useRef(new Set<string>());
  useEffect(() => {
    const names = tickedWaiting ? tickedWaiting.split("\n") : [];
    if (!checking || names.every((name) => putFirst.current.has(name))) {
      putFirst.current = new Set(names);
      return;
    }
    const id = setTimeout(() => {
      putFirst.current = new Set(names);
      void useMarketStore.getState().checkPrices(account.steamId, priceOrderNow.current, [], tickedNow.current);
    }, 900);
    return () => clearTimeout(id);
  }, [tickedWaiting, checking, account.steamId]);

  const unmarketable = (items ?? []).filter((i) => !i.marketable).length;
  const qtyOf = (i: InvItem) => qty[i.marketHashName] ?? i.count;
  // The price to ask, as typed; else by the strategy in the settings, so a
  // change there shows at once.
  const suggested = (i: InvItem) => {
    const p = prices[i.marketHashName];
    return p ? suggestPrice(wallet, p.lowestSell, p.highestBuy, market) : null;
  };
  const priceOf = (i: InvItem): number | null => {
    const typed = typedCents(price[i.marketHashName]);
    return typed !== undefined ? typed : suggested(i);
  };

  // Nothing is listed, and no amount written out as money, before Steam has said which currency the wallet is in.
  const ready = shown.filter((i) => selected.has(i.marketHashName) && qtyOf(i) > 0 && priceOf(i));
  const sellable = walletKnown ? ready : [];
  const totalBuyer = sellable.reduce((n, i) => n + (priceOf(i) ?? 0) * qtyOf(i), 0);
  const totalYou = sellable.reduce((n, i) => n + sellerReceives(priceOf(i) ?? 0, wallet) * qtyOf(i), 0);

  // The same three functions for as long as the page is open, so a row that didn't change isn't drawn again for their sake.
  const toggle = useCallback(
    (h: string) =>
      setSelected((s) => {
        const n = new Set(s);
        if (n.has(h)) n.delete(h);
        else n.add(h);
        return n;
      }),
    [],
  );
  const changeQty = useCallback(
    (i: InvItem, typed: string) => setQty((q) => ({ ...q, [i.marketHashName]: Math.max(0, Math.min(i.count, Number(typed) || 0)) })),
    [],
  );
  const changePrice = useCallback((name: string, typed: string) => setPrice((x) => ({ ...x, [name]: typed })), []);

  if (!items) {
    return loading ? (
      <Empty
        title="Loading your inventory…"
        body="Reading the Steam inventory (cards, emoticons, backgrounds, boosters) for this account. Nothing is listed until you confirm."
      />
    ) : (
      <Empty
        title="Load your inventory"
        body="Reads the Steam inventory (cards, emoticons, backgrounds, boosters) for this account. Nothing is listed until you confirm."
        action={
          <Button variant="primary" onClick={() => void load()}>
            Load inventory
          </Button>
        }
      />
    );
  }

  return (
    <div className="pb-16">
      <ProgressBar />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative">
          <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <TextInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search items or games" aria-label="Search items" className="w-64 pl-8" />
        </label>
        <Select
          label="Item type"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All marketable" },
            { value: "card", label: "Trading cards" },
            { value: "foil", label: "Foil cards" },
            { value: "emoticon", label: "Emoticons" },
            { value: "background", label: "Backgrounds" },
            { value: "booster", label: "Booster packs" },
            { value: "other", label: "Other" },
          ]}
        />
        <Button
          size="sm"
          disabled={!shown.some((i) => i.count > 1)}
          onClick={() => {
            const dupes = shown.filter((i) => i.count > 1);
            setSelected(new Set(dupes.map((i) => i.marketHashName)));
            setQty((q) => ({ ...q, ...Object.fromEntries(dupes.map((i) => [i.marketHashName, i.count - 1])) }));
          }}
        >
          Select duplicates, keep one
        </Button>
        <Button size="sm" variant="ghost" disabled={shown.length === 0} onClick={() => setSelected(new Set(shown.map((i) => i.marketHashName)))}>
          Select all
        </Button>
        <div className="ml-auto flex gap-2">
          <Button size="sm" icon={<RefreshCw size={13} className={cx(loading && "animate-spin")} />} disabled={loading} onClick={() => void load()}>
            Reload inventory
          </Button>
          <Button
            size="sm"
            icon={<Tag size={13} />}
            disabled={selected.size === 0 && shown.length === 0}
            title={selected.size > 0 ? "Ask Steam again for the prices of the items selected" : "Ask Steam again for the prices of the items shown"}
            onClick={() => {
              const inTable = sorted.map((i) => i.marketHashName);
              const there = new Set(inTable);
              const again =
                selected.size > 0
                  ? [...inTable.filter((name) => selected.has(name)), ...[...selected].filter((name) => !there.has(name))]
                  : inTable;
              const first = new Set(again);
              void useMarketStore.getState().checkPrices(account.steamId, [...again, ...priceOrder.filter((name) => !first.has(name))], again, tickedNow.current);
            }}
          >
            {selected.size > 0 ? `Refresh prices for ${selected.size} selected` : "Refresh prices"}
          </Button>
        </div>
      </div>

      <HiddenNotice hiding={hiding} />

      {shown.length === 0 ? (
        // An empty inventory is said as such: "match this filter" only when a filter is set.
        <Empty
          title="Nothing to sell here"
          body={
            filter !== "all" || query.trim()
              ? "No marketable items match this filter."
              : (items ?? []).length === 0
                ? "Your Steam inventory has no trading cards, backgrounds, emoticons or boosters."
                : "None of the items in your Steam inventory can be sold on the Market."
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-panel">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-line text-[12px] text-faint">
              <tr>
                <th className="w-10 px-4 py-2.5">
                  <SelectAllBox ids={shown.map((i) => i.marketHashName)} selected={selected} onChange={setSelected} />
                </th>
                <th className="py-2.5 font-normal">Item</th>
                <SortHead column="owned" label="Owned" sort={sort} onSort={setSort} className="px-3" />
                <SortHead column="sell" label="Sell" sort={sort} onSort={setSort} className="px-3" />
                <SortHead column="lowest" label="Lowest listing" sort={sort} onSort={setSort} className="px-3" />
                <SortHead column="highest" label="Highest offer" sort={sort} onSort={setSort} className="px-3" />
                <SortHead column="buyer" label="Buyer pays" sort={sort} onSort={setSort} className="px-3" />
                <SortHead column="receive" label="You receive" sort={sort} onSort={setSort} className="px-4" />
              </tr>
            </thead>
            <tbody
              onFocus={(e) => {
                if (e.target instanceof HTMLInputElement && e.target.type !== "checkbox") setTyping(true);
              }}
              onBlur={(e) => {
                if (!(e.relatedTarget instanceof HTMLInputElement && e.currentTarget.contains(e.relatedTarget) && e.relatedTarget.type !== "checkbox")) {
                  setTyping(false);
                }
              }}
            >
              {sorted.slice(0, limit).map((i) => (
                <ItemRow
                  key={i.marketHashName}
                  item={i}
                  p={prices[i.marketHashName]}
                  selected={selected.has(i.marketHashName)}
                  qty={qtyOf(i)}
                  typed={price[i.marketHashName]}
                  checking={checking}
                  wallet={wallet}
                  walletKnown={walletKnown}
                  market={market}
                  onToggle={toggle}
                  onQty={changeQty}
                  onPrice={changePrice}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shown.length > 0 && <MoreRows drawn={Math.min(limit, sorted.length)} total={sorted.length} onMore={showMore} />}
      {unmarketable > 0 && (
        <div className="mt-3 text-[12px] text-faint">
          {plural(unmarketable, "item")} not shown: Steam doesn't take {unmarketable === 1 ? "it" : "them"} on the market (gems, items acquired
          recently).
        </div>
      )}

      {!walletKnown && ready.length > 0 && (
        <div className="sticky bottom-4 mt-4 flex items-center gap-4 rounded-xl border border-line-strong bg-panel px-4 py-3 text-[13px] shadow-2xl">
          <span>
            Steam hasn't said yet which currency your wallet is in, so nothing can be listed for now. It comes with the first prices: press <b>Refresh prices</b>{" "}
            if none are on their way.
          </span>
        </div>
      )}
      {sellable.length > 0 && (
        <div className="sticky bottom-4 mt-4 flex items-center gap-4 rounded-xl border border-line-strong bg-panel px-4 py-3 shadow-2xl">
          <span className="text-[13px]">
            <span className="num">{plural(sellable.reduce((n, i) => n + qtyOf(i), 0), "item")}</span>, buyers pay{" "}
            <span className="num">{money(totalBuyer, currency)}</span>, you receive{" "}
            <span className="num text-ok">{money(totalYou, currency)}</span>
          </span>
          <Button className="ml-auto" variant="primary" onClick={() => setConfirm(true)}>
            List on the market
          </Button>
        </div>
      )}

      {confirm && (
        <Modal title="List these items?" onClose={() => setConfirm(false)}>
          <div className="flex flex-col gap-4">
            <p className="text-muted">
              IdleKit will create <span className="num text-ink">{plural(sellable.reduce((n, i) => n + qtyOf(i), 0), "listing")}</span>,
              pausing {settings.market.delayMs} ms between each to stay under Steam's limits. If your account uses the
              Steam Mobile Authenticator, each listing waits for you to confirm it in the app.
            </p>
            <div className="flex justify-between rounded-lg bg-well px-4 py-3">
              <span className="text-muted">You receive after Steam's fees</span>
              <span className="num text-[17px] text-ok">{money(totalYou, currency)}</span>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirm(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                busy={busy === "sell"}
                onClick={async () => {
                  setBusy("sell");
                  const req = sellable.map((i) => ({
                    marketHashName: i.marketHashName,
                    assetIds: i.assetIds.slice(0, qtyOf(i)),
                    buyerCents: priceOf(i)!,
                  }));
                  const r = await run(null, () => api.sell(account.steamId, req));
                  setBusy(null);
                  setConfirm(false);
                  if (r) {
                    const ok = r.filter((x) => x.ok).length;
                    const conf = r.filter((x) => x.needsConfirmation).length;
                    // Sent, with no answer back: not "not listed".
                    const unsure = r.filter((x) => x.unsure).length;
                    useApp
                      .getState()
                      .toast(
                        `Listed ${ok} of ${r.length}${conf ? `; confirm ${conf} in the Steam Mobile app` : ""}${
                          unsure ? `; ${unsure} got no answer from Steam and may be listed all the same: look under My listings` : ""
                        }`,
                        ok === r.length ? "ok" : ok + unsure === r.length ? "info" : "error",
                      );
                    // What was listed leaves the inventory and joins the listings.
                    void load();
                    void useMarketStore.getState().loadListings(account.steamId);
                  }
                }}
              >
                List {plural(sellable.reduce((n, i) => n + qtyOf(i), 0), "item")}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Listings({ account }: { account: Account }) {
  const run = useApp((s) => s.run);
  const { listings: all, listingsLoading: loading } = useMarket(account.steamId);
  // A listing only names its game ("<game> Trading Card"), so "Hide NSFW
  // games" goes by the names of the games in the library that it hides.
  useEnsureGames(account.steamId);
  const games = useApp((s) => s.games[account.steamId]);
  const hiding = useHiding(useAppIds(games));
  const list = useMemo(() => {
    if (!all || !hiding.on) return all;
    // Until the library is known, there is no telling which listings to hide.
    if (!games) return [];
    const names = games.filter((g) => hiding.hides(g.appid) && g.name.trim()).map((g) => g.name.trim().toLowerCase());
    return all.filter((l) => !names.some((name) => l.game.toLowerCase().startsWith(name)));
  }, [all, games, hiding]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const load = () => useMarketStore.getState().loadListings(account.steamId);
  // Fresh listings start with nothing selected.
  useEffect(() => setSelected(new Set()), [all]);

  if (!list) {
    return loading ? (
      <Empty title="Loading your listings…" body="What you have for sale, and anything still waiting for mobile confirmation." />
    ) : (
      <Empty
        title="Load your listings"
        body="Shows what you have for sale and anything still waiting for mobile confirmation."
        action={
          <Button variant="primary" onClick={() => void load()}>
            Load listings
          </Button>
        }
      />
    );
  }

  return (
    <div>
      <ProgressBar />
      <div className="mb-3 flex items-center gap-2">
        <Button size="sm" variant="ghost" disabled={list.length === 0} onClick={() => setSelected(new Set(list.map((l) => l.listingId)))}>
          Select all
        </Button>
        <div className="ml-auto flex gap-2">
          <Button size="sm" icon={<RefreshCw size={13} className={cx(loading && "animate-spin")} />} disabled={loading} onClick={() => void load()}>
            Refresh
          </Button>
          <Button
            size="sm"
            variant="danger"
            icon={<Trash size={13} />}
            disabled={selected.size === 0}
            busy={busy}
            onClick={async () => {
              setBusy(true);
              const n = await run(null, () => api.removeListings(account.steamId, [...selected]));
              setBusy(false);
              if (n !== undefined) useApp.getState().toast(`Removed ${plural(n, "listing")}`, "ok");
              // Read again either way: a removal that failed halfway, or went through without an answer, still took listings off.
              void load();
              // What was taken off the market is back in the inventory.
              if (n === undefined || n > 0) void useMarketStore.getState().loadInventory(account.steamId);
            }}
          >
            Remove {selected.size || ""} selected
          </Button>
        </div>
      </div>
      <HiddenNotice hiding={hiding} />
      {list.length === 0 ? (
        <Empty title="Nothing listed" body="Items you list from the Inventory tab show up here." />
      ) : (
        <div className="overflow-hidden rounded-xl border border-line bg-panel">
          {list.map((l, idx) => (
            <label key={l.listingId} className={cx("flex cursor-pointer items-center gap-4 px-4 py-2.5", idx > 0 && "border-t border-line")}>
              <input
                type="checkbox"
                className="size-4 accent-[var(--ink)]"
                checked={selected.has(l.listingId)}
                onChange={() =>
                  setSelected((s) => {
                    const n = new Set(s);
                    if (n.has(l.listingId)) n.delete(l.listingId);
                    else n.add(l.listingId);
                    return n;
                  })
                }
              />
              <div className="min-w-0 flex-1">
                <div className="truncate">{l.name}</div>
                <div className="truncate text-[12px] text-faint">{l.game}</div>
              </div>
              <span className="num text-muted">{l.priceText}</span>
              <Pill tone={l.status === "pending" ? "run" : "neutral"}>
                {l.status === "pending" ? "Awaiting confirmation" : "Listed"}
              </Pill>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
