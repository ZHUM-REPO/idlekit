// Selling from the CS2 inventory: every item with its wear, what the
// market asks and offers for it once it is ticked, a price to ask with what
// arrives after Steam's fees, and one last look before anything is listed.
import { RefreshCw, Search, Tag } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MoreRows, useRowLimit } from "../../components/MoreRows";
import { Button, Callout, Empty, Modal, Pill, TextInput, cx, smallInputClass } from "../../components/ui";
import { api } from "../../lib/api";
import { typedAmount, useCs2, useCs2Store } from "../../lib/cs2";
import { money, plural, sellerReceives, suggestPrice } from "../../lib/format";
import { useKept } from "../../lib/kept";
import { useApp } from "../../lib/store";
import type { Account, Cs2Depth, Cs2Item, MarketSettings, Wallet } from "../../lib/types";
import { ItemIcon, ItemName, Line, Wear } from "./parts";

/** Items that are the same in every way that sells (cases, keys, stickers) share a row; a skin has a row of its own. */
interface Row {
  key: string;
  item: Cs2Item;
  /** The ones of it that can be sold. */
  sellable: Cs2Item[];
  count: number;
}

function rowsOf(items: Cs2Item[]): Row[] {
  const rows = new Map<string, Row>();
  for (const item of items) {
    const alike = item.float === null && item.pattern === null && !item.protected && item.hashName !== "";
    const key = alike ? `n:${item.hashName}:${item.marketable ? 1 : 0}` : `a:${item.assetId}`;
    const row = rows.get(key) ?? { key, item, sellable: [], count: 0 };
    row.count += 1;
    if (item.marketable) row.sellable.push(item);
    rows.set(key, row);
  }
  return [...rows.values()];
}

/** What an item's order book said, or that it is being read, or why it couldn't be. */
type Book = Cs2Depth | "reading" | "none" | { error: string };
/** That, and when: a price is only suggested from an order book read a moment ago. */
interface Looked {
  at: number;
  book: Book;
}

/** How long an order book is gone by, how long before one that couldn't be read is asked for again by itself, and how long one may be on its way. */
const BOOK_GOOD_FOR_MS = 5 * 60_000;
const BOOK_TRY_AGAIN_MS = 60_000;
const BOOK_ON_ITS_WAY_MS = 30_000;

function failed(book: Book): book is { error: string } {
  return typeof book === "object" && "error" in book;
}

/** Whether what is known of an order book still stands, so it needn't be asked for now. */
function stands(looked: Looked | undefined, now: number): boolean {
  if (!looked) return false;
  const age = now - looked.at;
  return age < (looked.book === "reading" ? BOOK_ON_ITS_WAY_MS : failed(looked.book) ? BOOK_TRY_AGAIN_MS : BOOK_GOOD_FOR_MS);
}

/** The order book in what is known of an item, when it was read. */
function depthIn(looked: Looked | undefined): Cs2Depth | null {
  const b = looked?.book;
  return b && typeof b === "object" && "currency" in b ? b : null;
}

/**
 * What the buyer pays for one of a row: what was typed, else a price by the
 * market strategy in Settings. Never from an order book read a while ago
 * (`fresh` says it still stands): the market has moved since.
 */
function priceFor(typed: string | undefined, looked: Looked | undefined, fresh: boolean, wallet: Wallet | null, market: MarketSettings | undefined): number | null {
  if (!wallet) return null;
  if (typed !== undefined && typed.trim() !== "") return typedAmount(typed);
  const d = depthIn(looked);
  if (!d || !market || d.currency !== wallet.currency || !fresh) return null;
  return suggestPrice(wallet, d.lowestSell, d.highestBuy, market);
}

/**
 * One row of the table. A row is drawn again only when something of its own
 * changes (its tick, its order book, a number typed in it): with a thousand
 * items, a keystroke in one price box is one row's work, not a thousand's.
 */
const SellRow = memo(function SellRow({
  row: r,
  selected: sel,
  looked: lookedAt,
  fresh,
  typed,
  amount,
  wallet,
  market,
  onToggle,
  onTyped,
  onAmount,
}: {
  row: Row;
  selected: boolean;
  looked: Looked | undefined;
  /** What is known of its order book still stands. */
  fresh: boolean;
  /** What is typed in its price box, and in its "how many" box, if anything. */
  typed: string | undefined;
  amount: string | undefined;
  wallet: Wallet | null;
  market: MarketSettings | undefined;
  onToggle: (row: Row) => void;
  onTyped: (key: string, text: string) => void;
  onAmount: (key: string, text: string) => void;
}) {
  const can = r.sellable.length > 0;
  const looked = lookedAt?.book;
  const d = depthIn(lookedAt);
  const price = sel ? priceFor(typed, lookedAt, fresh, wallet, market) : null;
  const none = looked === "reading" ? "…" : "—";
  const about =
    looked === undefined
      ? undefined
      : looked === "reading"
        ? "Its order book is on the way"
        : looked === "none"
          ? "Steam has no market for this item"
          : failed(looked)
            ? `${looked.error}. Tick the item again to ask once more`
            : undefined;
  return (
    <tr className={cx("border-t border-line first:border-t-0", sel && "bg-raised/50", !can && "opacity-70")}>
      <td className="px-4 py-2">
        <input type="checkbox" className="size-4 accent-[var(--ink)]" checked={sel} disabled={!can} onChange={() => onToggle(r)} aria-label={`Select ${r.item.name}`} />
      </td>
      <td className="py-2">
        <div className="flex items-center gap-3">
          <ItemIcon src={r.item.iconUrl} size={44} />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <ItemName name={r.item.name} color={r.item.color} />
              {r.count > 1 && <span className="num flex-none text-[12px] text-faint">× {r.count}</span>}
              {r.item.protected && <Pill tone="run">Trade protected</Pill>}
              {!r.item.protected && !can && <Pill>Can't be sold</Pill>}
            </div>
            <div className="truncate text-[12px] text-faint">
              {r.item.kind}
              {r.item.notes.length > 0 ? ` · ${r.item.notes[0]}` : ""}
            </div>
          </div>
        </div>
      </td>
      <td className="px-3 py-2">{r.item.float !== null ? <Wear float={r.item.float} /> : <span className="text-faint">{r.item.exterior || "—"}</span>}</td>
      <td className="num px-3 py-2 text-right text-muted" title={about}>
        {d ? money(d.lowestSell, d.currency) : none}
      </td>
      <td className="num px-3 py-2 text-right text-muted" title={about}>
        {d ? money(d.highestBuy, d.currency) : none}
      </td>
      <td className="px-3 py-2 text-right">
        {r.sellable.length > 1 ? (
          <input
            aria-label={`How many ${r.item.name} to sell`}
            type="number"
            min={1}
            max={r.sellable.length}
            disabled={!sel}
            value={amount ?? "1"}
            onChange={(e) => onAmount(r.key, e.target.value)}
            className={cx(smallInputClass, "num w-16 text-right")}
          />
        ) : (
          <span className="num text-muted">{can ? 1 : "—"}</span>
        )}
      </td>
      <td className="px-3 py-2 text-right">
        <input
          aria-label={`Price a buyer pays for ${r.item.name}`}
          inputMode="decimal"
          disabled={!sel || !wallet}
          placeholder={sel && price !== null ? (price / 100).toFixed(2) : ""}
          value={typed ?? ""}
          onChange={(e) => onTyped(r.key, e.target.value)}
          className={cx(smallInputClass, "num w-24 text-right")}
        />
      </td>
      <td className="num px-4 py-2 text-right">{price !== null && wallet ? money(sellerReceives(price, wallet), wallet.currency) : "—"}</td>
    </tr>
  );
});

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
      <span className="num text-[12px] text-muted">
        {p.done} / {p.total}
      </span>
      <Button size="sm" onClick={() => void api.marketCancel()}>
        Cancel
      </Button>
    </div>
  );
}

export function SellTab({ account }: { account: Account }) {
  const steamId = account.steamId;
  const { inventory, inventoryLoading, buyer } = useCs2(steamId);
  const settings = useApp((s) => s.settings);
  const [query, setQuery] = useKept("cs2.sell.query", "");
  const [onlySellable, setOnlySellable] = useKept("cs2.sell.only", true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [books, setBooks] = useKept<Record<string, Looked>>(`cs2.sell.books.${steamId}`, {});
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  // Without the wallet there is no telling which currency a price is in, nor what arrives after fees.
  const wallet = buyer?.wallet ?? null;
  const [walletAsked, setWalletAsked] = useState<"asking" | "failed" | "read">(buyer ? "read" : "asking");
  const readWallet = () => {
    setWalletAsked("asking");
    void useCs2Store
      .getState()
      .loadBuyer(steamId, true)
      .then((b) => setWalletAsked(b ? "read" : "failed"));
  };
  // The time, as far as order books go: looked at again while something is ticked.
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const store = useCs2Store.getState();
    store.need(steamId, "inventory");
    // The wallet's currency and fee numbers, for "you receive".
    if (!buyer) readWallet();
    // Once per account, when the tab opens.
  }, [steamId]);

  const rows = useMemo(() => rowsOf(inventory ?? []), [inventory]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => (!onlySellable || r.sellable.length > 0) && (!q || r.item.name.toLowerCase().includes(q) || r.item.kind.toLowerCase().includes(q)));
  }, [rows, query, onlySellable]);
  // A long table is drawn a part at a time (see MoreRows); another filter starts at its top.
  const [limit, showMore] = useRowLimit(`${query.trim().toLowerCase()}|${onlySellable}`);
  // What is ticked and still there to sell.
  const ticked = useMemo(() => rows.filter((r) => selected.has(r.key) && r.sellable.length > 0), [rows, selected]);

  // The order books of ticked items are read one after the other, at the market's pace: the ones
  // not read yet, the ones read too long ago to go by, and after a while the ones that couldn't be read.
  const reading = useRef(false);
  const wanted = useMemo(() => [...new Set(ticked.map((r) => r.item.hashName))].filter((name) => name && !stands(books[name], Date.now())), [ticked, books, now]);
  const anyTicked = ticked.length > 0;
  useEffect(() => {
    if (!anyTicked) return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [anyTicked]);
  useEffect(() => {
    if (reading.current || wanted.length === 0) return;
    reading.current = true;
    const name = wanted[0];
    setBooks((b) => ({ ...b, [name]: { at: Date.now(), book: "reading" } }));
    void (async () => {
      let book: Book;
      try {
        book = (await api.cs2Book(steamId, name)) ?? "none";
      } catch (e) {
        book = { error: String(e) };
      }
      // Kept even if the tab was left meanwhile: nothing stays "on its way" for good.
      setBooks((b) => ({ ...b, [name]: { at: Date.now(), book } }));
      await new Promise((r) => setTimeout(r, Math.max(300, settings?.market.delayMs ?? 1500)));
      reading.current = false;
      // The next one starts now.
      setNow(Date.now());
    })();
  }, [wanted]);

  const lookedOf = (r: Row): Looked | undefined => books[r.item.hashName];
  /** What the buyer pays for one of a row (see priceFor). */
  const priceOf = (r: Row): number | null => priceFor(typed[r.key], lookedOf(r), stands(lookedOf(r), now), wallet, settings?.market);
  const amountOf = (r: Row) => {
    const n = Number(amounts[r.key] ?? "1");
    return Number.isInteger(n) ? Math.min(Math.max(n, 1), r.sellable.length) : 1;
  };
  const toList = ticked
    .map((r) => ({ row: r, price: priceOf(r), amount: amountOf(r) }))
    .filter((x): x is { row: Row; price: number; amount: number } => x.price !== null && !!wallet && sellerReceives(x.price, wallet) > 0);
  const listings = toList.reduce((n, x) => n + x.amount, 0);
  const receive = wallet ? toList.reduce((n, x) => n + sellerReceives(x.price, wallet) * x.amount, 0) : 0;

  // What is ticked and known right now, for the functions below: they stay the same functions for
  // as long as the tab is open, so a row that didn't change isn't drawn again for their sake.
  const selectedNow = useRef(selected);
  selectedNow.current = selected;
  const booksNow = useRef(books);
  booksNow.current = books;
  const toggle = useCallback(
    (row: Row) => {
      // Ticking an item whose order book couldn't be read asks for it again at once.
      const looked = booksNow.current[row.item.hashName];
      if (!selectedNow.current.has(row.key) && looked && failed(looked.book)) {
        setBooks((b) => {
          const { [row.item.hashName]: _gone, ...rest } = b;
          return rest;
        });
      }
      setNow(Date.now());
      setSelected((s) => {
        const next = new Set(s);
        if (next.has(row.key)) next.delete(row.key);
        else next.add(row.key);
        return next;
      });
    },
    [setBooks],
  );
  const changeTyped = useCallback((key: string, text: string) => setTyped((t) => ({ ...t, [key]: text })), []);
  const changeAmount = useCallback((key: string, text: string) => setAmounts((a) => ({ ...a, [key]: text })), []);

  const sell = async () => {
    setBusy(true);
    const items = toList.flatMap((x) => x.row.sellable.slice(0, x.amount).map((a) => ({ assetId: a.assetId, hashName: a.hashName, buyerCents: x.price })));
    const out = await useApp.getState().run(null, () => api.cs2Sell(steamId, items));
    setBusy(false);
    setReview(false);
    if (!out) return;
    const ok = out.filter((o) => o.ok).length;
    const confirm = out.filter((o) => o.ok && o.needsConfirmation).length;
    // A refusal says why; one that went out and got no answer isn't a refusal, and says to look.
    const failed = out.find((o) => !o.ok && !o.unsure) ?? out.find((o) => !o.ok);
    const refused = out.some((o) => !o.ok && !o.unsure);
    useApp
      .getState()
      .toast(
        `Listed ${ok} of ${out.length}${confirm ? `; ${confirm} to confirm in the Steam mobile app` : ""}${failed ? `. ${failed.message}` : ""}`,
        failed ? (ok || !refused ? "info" : "error") : "ok",
      );
    setSelected(new Set());
    setTyped({});
    const store = useCs2Store.getState();
    void store.loadInventory(steamId);
    void store.loadMine(steamId);
  };

  if (!inventory) {
    return inventoryLoading ? (
      <Empty title="Loading your CS2 inventory…" body="Every Counter-Strike 2 item on this account, with what can be sold." />
    ) : (
      <Empty
        title="Load your CS2 inventory"
        body="Shows your Counter-Strike 2 items and what each can be listed for."
        action={
          <Button variant="primary" onClick={() => void useCs2Store.getState().loadInventory(steamId)}>
            Load inventory
          </Button>
        }
      />
    );
  }

  const protectedCount = inventory.filter((i) => i.protected).length;
  return (
    <div>
      <ProgressBar />
      {!wallet && walletAsked === "failed" && (
        <div className="mb-4">
          <Callout tone="bad">
            <div className="font-medium">Your wallet couldn't be read</div>
            <div className="mt-1">
              Without it there is no telling which currency a price is in, or what you would receive after Steam's fees, so nothing can be listed from here for now.
            </div>
            <div className="mt-3">
              <Button size="sm" onClick={readWallet}>
                Try again
              </Button>
            </div>
          </Callout>
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <TextInput className="w-full pl-8" placeholder="Filter your items" aria-label="Filter your items" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-[13px] text-muted">
          <input type="checkbox" className="size-4 accent-[var(--ink)]" checked={onlySellable} onChange={(e) => setOnlySellable(e.target.checked)} />
          Only what can be sold
        </label>
        <Button size="sm" icon={<RefreshCw size={13} className={cx(inventoryLoading && "animate-spin")} />} disabled={inventoryLoading} onClick={() => void useCs2Store.getState().loadInventory(steamId)}>
          Refresh
        </Button>
        <Button variant="primary" icon={<Tag size={14} />} disabled={toList.length === 0} onClick={() => setReview(true)}>
          List {listings || ""} selected…
        </Button>
      </div>
      <div className="mb-3 text-[12px] text-faint">
        {plural(inventory.length, "item")}, {inventory.filter((i) => i.marketable).length} to sell
        {protectedCount > 0 ? `, ${protectedCount} trade protected (received in a trade in the last week)` : ""}. Tick an item to see what the market asks and offers for it.
      </div>

      {shown.length === 0 ? (
        <Empty title="Nothing here" body={inventory.length === 0 ? "This account has no Counter-Strike 2 items, or its inventory can't be read." : "No item matches this filter."} />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-panel">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-line text-[12px] text-faint">
              <tr>
                <th className="w-10 px-4 py-2.5" />
                <th className="py-2.5 font-normal">Item</th>
                <th className="px-3 py-2.5 font-normal">Wear</th>
                <th className="px-3 py-2.5 text-right font-normal">Lowest listing</th>
                <th className="px-3 py-2.5 text-right font-normal">Highest offer</th>
                <th className="px-3 py-2.5 text-right font-normal">Sell</th>
                <th className="px-3 py-2.5 text-right font-normal">Buyer pays</th>
                <th className="px-4 py-2.5 text-right font-normal">You receive</th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, limit).map((r) => {
                const looked = books[r.item.hashName];
                return (
                  <SellRow
                    key={r.key}
                    row={r}
                    selected={selected.has(r.key)}
                    looked={looked}
                    fresh={stands(looked, now)}
                    typed={typed[r.key]}
                    amount={amounts[r.key]}
                    wallet={wallet}
                    market={settings?.market}
                    onToggle={toggle}
                    onTyped={changeTyped}
                    onAmount={changeAmount}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {shown.length > 0 && <MoreRows drawn={Math.min(limit, shown.length)} total={shown.length} onMore={showMore} />}

      {review && wallet && (
        <Modal title="List these on the market?" onClose={busy ? () => undefined : () => setReview(false)} width={520}>
          <div className="max-h-[300px] overflow-auto rounded-lg border border-line">
            {toList.map((x, i) => (
              <div key={x.row.key} className={cx("flex items-center gap-3 px-3 py-2 text-[13px]", i > 0 && "border-t border-line")}>
                <ItemIcon src={x.row.item.iconUrl} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="flex">
                    <ItemName name={x.row.item.name} color={x.row.item.color} />
                  </div>
                  {x.row.item.float !== null && <div className="text-[12px] text-faint">Wear {x.row.item.float.toFixed(4)}</div>}
                </div>
                <span className="num text-muted">{x.amount > 1 ? `${x.amount} × ` : ""}</span>
                <span className="num">{money(x.price, wallet.currency)}</span>
              </div>
            ))}
          </div>
          <div className="mt-3 rounded-lg border border-line bg-well/40 px-4 py-2 text-[13px]">
            <Line label={`Buyers pay, for ${plural(listings, "listing")}`} value={money(toList.reduce((n, x) => n + x.price * x.amount, 0), wallet.currency)} />
            <Line strong label="You receive, after Steam's fees" value={money(receive, wallet.currency)} />
          </div>
          {ticked.length > toList.length && (
            <div className="mt-3">
              <Callout>{plural(ticked.length - toList.length, "ticked item")} {ticked.length - toList.length === 1 ? "has" : "have"} no price yet and {ticked.length - toList.length === 1 ? "is" : "are"} left out. Type a price for them, or wait for their order book.</Callout>
            </div>
          )}
          <div className="mt-3 text-[12px] text-muted">A listing may have to be confirmed in the Steam mobile app before it shows on the market. It can be taken back under My orders.</div>
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => setReview(false)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" busy={busy} onClick={() => void sell()}>
              List {plural(listings, "item")}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
