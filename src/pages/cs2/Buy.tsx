// Buying with the Steam Wallet: one listing at the price shown, or an order
// to buy at up to a price. Nothing is sent before the buyer has seen the
// total, agreed to Steam's terms and pressed the button; what Steam asks to
// be confirmed in the mobile app is waited for, and can be given up on.
// What went out and got no answer back is never called failed: it may have
// gone through, and is said to be unknown until the buyer has looked.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Callout, Modal, inputClass } from "../../components/ui";
import { api } from "../../lib/api";
import { typedAmount, useCs2, useCs2Store } from "../../lib/cs2";
import { currencyCode, money, plural, sellerReceives } from "../../lib/format";
import type { Cs2Bought, Cs2Buyer, Cs2Depth, Cs2Listing, Cs2OrderStatus } from "../../lib/types";
import { Agree, ItemIcon, ItemName, Line, Wear, unsureTitle } from "./parts";

/** How often Steam is asked whether a purchase was confirmed, and for how long. */
const CONFIRM_EVERY_MS = 3000;
const CONFIRM_TRIES = 40;
/** How many asks in a row may bring no answer, while a purchase waits to be confirmed, before the wait is ended. */
const UNANSWERED_IN_A_ROW = 4;
/** The most a price can be for the fee arithmetic here (32 bits of minor units): dearer than that is left to Steam's own page. */
const MOST_MINOR = 0xffff_ffff;

type Phase =
  | { at: "review" }
  | { at: "sending" }
  | { at: "confirming"; tries: number }
  | { at: "done"; result: Cs2Bought }
  | { at: "refused"; why: string }
  /** It went out, and no answer says how it went. */
  | { at: "unsure"; why: string };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Sends a purchase once, then, when Steam wants it confirmed, asks again every few seconds until it is, it is refused or the wait is given up.
 *
 * Three ways an ask can end are kept apart: Steam answered (bought, refused, or still waiting); the ask never left or was turned down
 * before the market saw it (the command fails: nothing happened); and the ask went out and no answer says how it went (`unsure`: it may
 * have gone through). The last is never called "not bought".
 */
function usePurchase(send: (confirmation: string | null) => Promise<Cs2Bought>) {
  const [phase, setPhase] = useState<Phase>({ at: "review" });
  const alive = useRef(true);
  const gaveUp = useRef(false);
  // Set on every mount: a development build mounts everything twice.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const start = async () => {
    gaveUp.current = false;
    setPhase({ at: "sending" });
    let confirmation: string | null = null;
    let tries = 0;
    // Asks in a row, while waiting, that brought no answer.
    let unanswered = 0;
    // One of them went out and nothing came back: it may be the one that completed the purchase.
    let maybeDone = false;
    for (;;) {
      let r: Cs2Bought | null = null;
      let failed = "";
      try {
        r = await send(confirmation);
      } catch (e) {
        failed = String(e);
      }
      if (!alive.current) return;
      if (gaveUp.current) {
        // Stopped while this ask was on its way: what it brought back still counts.
        if (r?.ok) setPhase({ at: "done", result: r });
        else if (r?.unsure) setPhase({ at: "unsure", why: r.message });
        return;
      }
      if (confirmation === null) {
        // The first send. What never left, or was turned down, bought nothing.
        if (!r) {
          setPhase({ at: "refused", why: failed });
          return;
        }
        if (r.unsure) {
          setPhase({ at: "unsure", why: r.message });
          return;
        }
      } else if (!r || r.unsure) {
        // An ask while waiting that brought no answer says nothing about the purchase, which still waits at Steam: keep asking.
        if (r) maybeDone = true;
        if (++unanswered >= UNANSWERED_IN_A_ROW) {
          setPhase(
            maybeDone
              ? { at: "unsure", why: r ? r.message : failed }
              : { at: "refused", why: `Steam couldn't be asked whether it was confirmed, so nothing was bought (${failed}). Decline the request in the Steam mobile app if it is still there.` },
          );
          return;
        }
        r = null;
      }
      if (r) {
        unanswered = 0;
        if (r.ok) {
          setPhase({ at: "done", result: r });
          return;
        }
        if (!r.needsConfirmation || !r.confirmationId) {
          // Steam says no. After an ask that got no answer, that "no" may be about a purchase the lost ask completed.
          const why = r.message || "Steam refused without saying why.";
          setPhase(maybeDone ? { at: "unsure", why: `An ask got no answer, and Steam then said: ${why}` } : { at: "refused", why });
          return;
        }
        // Steam still waits, so no ask before this one completed it.
        maybeDone = false;
        confirmation = r.confirmationId;
      }
      if (++tries > CONFIRM_TRIES) {
        setPhase(
          maybeDone
            ? { at: "unsure", why: "It wasn't confirmed in time, and one ask in between got no answer" }
            : { at: "refused", why: "It wasn't confirmed in time, so nothing was bought. Start again when you have the Steam mobile app at hand." },
        );
        return;
      }
      setPhase({ at: "confirming", tries });
      await wait(CONFIRM_EVERY_MS);
      if (!alive.current || gaveUp.current) return;
    }
  };
  const giveUp = () => {
    gaveUp.current = true;
    setPhase({ at: "refused", why: "Stopped waiting, so nothing was bought. Decline the request in the Steam mobile app if it is still there." });
  };
  return { phase, start, giveUp, back: () => setPhase({ at: "review" }) };
}

/** The wallet before and now, as plain facts: what a purchase without an answer can be judged by. */
function WalletSince({ steamId, before }: { steamId: string; before: number | null }) {
  const buyer = useCs2(steamId).buyer;
  const [read, setRead] = useState<"reading" | "read" | "failed">("reading");
  useEffect(() => {
    let on = true;
    // A moment first: Steam takes one to take a purchase off the wallet.
    const timer = setTimeout(() => {
      void useCs2Store
        .getState()
        .loadBuyer(steamId, true)
        .then((b) => on && setRead(b ? "read" : "failed"));
    }, 1500);
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, [steamId]);
  if (read === "reading") return <>Reading your wallet again…</>;
  if (read === "failed" || !buyer || buyer.balance === null || before === null) return <>Your wallet couldn't be read again just now.</>;
  return buyer.balance === before ? (
    <>
      Your wallet still has <span className="num">{money(before, buyer.currency)}</span>. If it stays that way, nothing was bought.
    </>
  ) : (
    <>
      Your wallet had <span className="num">{money(before, buyer.currency)}</span> before and has <span className="num">{money(buyer.balance, buyer.currency)}</span> now.
    </>
  );
}

/** Said when something went out and no answer tells how it went. */
function Unsure({ why, then, steamId, before, onClose }: { why: string; then: ReactNode; steamId: string; before: number | null; onClose: () => void }) {
  return (
    <div className="mt-4">
      <Callout tone="run">
        <div className="font-medium">{unsureTitle(why)}</div>
        <div className="mt-1">
          {why.replace(/[.\s]+$/, "")}. {then}
        </div>
        <div className="mt-2 text-muted">
          <WalletSince steamId={steamId} before={before} />
        </div>
      </Callout>
      <div className="mt-4 flex justify-end">
        <Button variant="primary" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}

/** The tax Steam adds on the fees in some countries, worked out as its purchase dialog does. */
function taxOn(fee: number, buyer: Cs2Buyer | null): number {
  return buyer && buyer.taxPercent > 0 && fee > 2 ? Math.floor((fee * buyer.taxPercent) / 100 + 0.5) : 0;
}

/** What keeps a purchase of `total` in `currency` from being sent, in words; null when nothing does. */
function objection(buyer: Cs2Buyer | null, currency: number, total: number): string | null {
  if (!buyer) return null;
  if (currency !== buyer.currency) return "Steam shows this price in another currency than your wallet's, so it can't be bought from here. Open the item again.";
  if (buyer.balance !== null && total > buyer.balance) return `Your wallet has ${money(buyer.balance, buyer.currency)}: not enough for this.`;
  if (buyer.needsBilling && !buyer.hasBilling)
    return "Steam asks for a billing address with purchases from your country and has none saved. Buy once on Steam's own market page, which saves it.";
  return null;
}

function Waiting({ buyer, tries, onGiveUp }: { buyer: Cs2Buyer | null; tries: number; onGiveUp: () => void }) {
  return (
    <div>
      <Callout tone="run">
        <div className="font-medium">{buyer?.confirmation === 1 ? "Confirm this purchase by e-mail" : "Confirm this purchase in the Steam mobile app"}</div>
        <div className="mt-1 text-muted">
          Steam is waiting for you to approve it. Keep this open: IdleKit asks Steam every few seconds and finishes the purchase as soon as it is
          approved (asked {tries} time{tries === 1 ? "" : "s"} so far).
        </div>
      </Callout>
      <div className="mt-4 flex justify-end">
        <Button onClick={onGiveUp}>Stop waiting</Button>
      </div>
    </div>
  );
}

export function BuyListingDialog({
  steamId,
  listing,
  holdDays,
  onClose,
  onBought,
}: {
  steamId: string;
  listing: Cs2Listing;
  holdDays: number;
  onClose: () => void;
  onBought: () => void;
}) {
  const buyer = useCs2(steamId).buyer;
  const [agreed, setAgreed] = useState(false);
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    void useCs2Store.getState().loadBuyer(steamId).then(() => setAsked(true));
  }, [steamId]);
  const tax = taxOn(listing.fee, buyer);
  const total = listing.price + listing.fee + tax;
  const { phase, start, giveUp, back } = usePurchase((confirmation) =>
    api.cs2BuyListing(steamId, { listingId: listing.listingId, hashName: listing.hashName, price: listing.price, fee: listing.fee, currency: listing.currency }, confirmation),
  );
  // What the wallet held when the purchase was sent: what an unanswered one is judged by.
  const before = useRef<number | null>(null);
  useEffect(() => {
    if (phase.at === "unsure") {
      // Bought or not, the listings are read again: a bought one is gone from them.
      onBought();
      return;
    }
    if (phase.at !== "done") return;
    const store = useCs2Store.getState();
    if (phase.result.balance !== null) store.setBuyerBalance(steamId, phase.result.balance);
    else void store.loadBuyer(steamId, true);
    onBought();
    // Only when the purchase is done, or may be.
  }, [phase.at]);
  // In a currency of many small units a dear item costs more of them than the fee arithmetic here holds.
  const tooDear = listing.price > MOST_MINOR || listing.fee > MOST_MINOR || total > MOST_MINOR;
  const no = tooDear
    ? "This costs more than IdleKit works out fees for, so it can't be bought from here. Buy it on Steam's own market page."
    : objection(buyer, listing.currency, total);
  const busy = phase.at === "sending" || phase.at === "confirming";
  const buy = () => {
    before.current = buyer?.balance ?? null;
    void start();
  };
  return (
    <Modal title="Buy this item" onClose={busy ? () => undefined : onClose} width={480}>
      <div className="flex items-center gap-3">
        <ItemIcon src={listing.image ?? listing.iconUrl} size={64} />
        <div className="min-w-0">
          <div className="flex text-[15px] font-medium">
            <ItemName name={listing.name} color={listing.color} />
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
            {listing.float !== null && <Wear float={listing.float} />}
            {listing.pattern !== null && <span>Pattern {listing.pattern}</span>}
            {listing.stickers.length > 0 && <span>{plural(listing.stickers.length, "sticker or charm", "stickers or charms")}</span>}
          </div>
        </div>
      </div>

      {phase.at === "done" ? (
        <div className="mt-4">
          <Callout tone="ok">
            <div className="font-medium">Bought for {money(total, listing.currency)}</div>
            <div className="mt-1 text-muted">
              It is in your CS2 inventory.{holdDays > 0 ? ` Steam keeps a bought item from being traded or sold on for ${plural(holdDays, "day")}.` : ""}
              {phase.result.balance !== null ? ` Your wallet now has ${money(phase.result.balance, listing.currency)}.` : ""}
            </div>
          </Callout>
          <div className="mt-4 flex justify-end">
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      ) : phase.at === "confirming" ? (
        <div className="mt-4">
          <Waiting buyer={buyer} tries={phase.tries} onGiveUp={giveUp} />
        </div>
      ) : phase.at === "unsure" ? (
        <Unsure
          why={phase.why}
          then="The purchase was sent, and it may have gone through all the same. Look at your CS2 inventory and your wallet before buying this again."
          steamId={steamId}
          before={before.current}
          onClose={onClose}
        />
      ) : (
        <>
          <div className="mt-4 rounded-lg border border-line bg-well/40 px-4 py-2 text-[13px]">
            <Line label="Price (goes to the seller)" value={money(listing.price, listing.currency)} />
            <Line label="Steam's and the game's fees" value={money(listing.fee, listing.currency)} />
            {tax > 0 && <Line label={`Tax on the fees (${buyer?.taxPercent}%)`} value={money(tax, listing.currency)} />}
            <Line strong label="You pay" value={money(total, listing.currency)} />
          </div>
          <div className="mt-2 text-[12px] text-muted">
            {buyer ? (
              buyer.balance !== null ? (
                <>
                  Wallet: <span className="num">{money(buyer.balance, buyer.currency)}</span>
                  {buyer.balance >= total && (
                    <>
                      , <span className="num">{money(buyer.balance - total, buyer.currency)}</span> after this purchase
                    </>
                  )}
                </>
              ) : (
                "Steam didn't say what is in the wallet."
              )
            ) : asked ? (
              "The wallet couldn't be read, so this can't be bought right now."
            ) : (
              "Reading the wallet…"
            )}
          </div>
          {phase.at === "refused" && (
            <div className="mt-3">
              <Callout tone="bad">
                <div className="font-medium">Not bought</div>
                <div className="mt-1">{phase.why}</div>
              </Callout>
            </div>
          )}
          {no && phase.at !== "refused" && (
            <div className="mt-3">
              <Callout tone="bad">{no}</Callout>
            </div>
          )}
          <div className="mt-4">
            <Agree checked={agreed} onChange={setAgreed} />
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            {phase.at === "refused" ? (
              <Button onClick={back}>Back</Button>
            ) : (
              <Button variant="primary" busy={phase.at === "sending"} disabled={!buyer || !agreed || !!no} onClick={buy}>
                Buy for {money(total, listing.currency)}
              </Button>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

/** How often and how long a new order is looked at to see whether it bought at once. */
const STATUS_EVERY_MS = 2500;
const STATUS_TRIES = 5;

export function BuyOrderDialog({
  steamId,
  hashName,
  name,
  iconUrl,
  depth,
  buyNow,
  onClose,
  onPlaced,
}: {
  steamId: string;
  hashName: string;
  name: string;
  iconUrl: string;
  depth: Cs2Depth | null;
  /** Opened to buy at the cheapest price there is, not to wait for a lower one. */
  buyNow: boolean;
  onClose: () => void;
  onPlaced: () => void;
}) {
  const buyer = useCs2(steamId).buyer;
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    void useCs2Store.getState().loadBuyer(steamId).then(() => setAsked(true));
  }, [steamId]);
  // Neither the wallet nor the order book read yet: no currency is named until one is.
  const knownCurrency = buyer?.currency ?? depth?.currency ?? null;
  const currency = knownCurrency ?? 1;
  const step = buyer?.wallet.increment ?? 1;
  const start0 = buyNow ? depth?.lowestSell : depth?.highestBuy != null ? depth.highestBuy + step : depth?.lowestSell;
  const [price, setPrice] = useState(start0 ? (start0 / 100).toFixed(2) : "");
  const [quantity, setQuantity] = useState("1");
  const [agreed, setAgreed] = useState(false);
  const [status, setStatus] = useState<Cs2OrderStatus | null>(null);
  const each = typedAmount(price);
  const count = /^\d+$/.test(quantity.trim()) ? Number(quantity) : 0;
  const total = each !== null ? each * count : 0;
  const { phase, start, giveUp, back } = usePurchase((confirmation) => api.cs2BuyOrder(steamId, hashName, each ?? 0, count, confirmation));
  // What the wallet held when the order was sent: what an unanswered one is judged by.
  const before = useRef<number | null>(null);
  const alive = useRef(true);
  // Set on every mount: a development build mounts everything twice.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // A new order is looked at a few times: one at or above the cheapest listing buys within moments.
  useEffect(() => {
    if (phase.at === "unsure") {
      // Placed or not, the orders are read again: a placed one is among them.
      onPlaced();
      return;
    }
    if (phase.at !== "done") return;
    onPlaced();
    const id = phase.result.orderId;
    if (!id) return;
    void (async () => {
      for (let i = 0; i < STATUS_TRIES && alive.current; i++) {
        await wait(STATUS_EVERY_MS);
        if (!alive.current) return;
        try {
          const s = await api.cs2OrderStatus(steamId, id);
          setStatus(s);
          if (!s.active || s.remaining === 0) break;
        } catch {
          break;
        }
      }
      if (alive.current) {
        void useCs2Store.getState().loadBuyer(steamId, true);
        onPlaced();
      }
    })();
    // Only when the order is placed.
  }, [phase.at]);

  const lowest = depth?.lowestSell ?? null;
  const tooLow = each !== null && buyer ? sellerReceives(each, buyer.wallet) === 0 : false;
  // More than the 32 bits of minor units an order from here is written in: a number, but not one to send.
  const tooMuch = each === null && /^\d+([.,]\d{0,2})?$/.test(price.trim()) && Number(price.trim().replace(",", ".")) * 100 >= 4e9;
  const badInput =
    each === null
      ? tooMuch
        ? "That is more than an order from here can be for. Place it on Steam's own market page."
        : "Type the most you would pay for one."
      : count < 1 || count > 100
        ? "An order from here is for 1 to 100 of an item."
        : tooLow
          ? "That is below the lowest price an item can sell at."
          : null;
  // An order may stand for more than the wallet holds, up to ten times it; buying at once needs the money there.
  const overLimit = buyer?.balance != null && total > buyer.balance * 10;
  const no =
    objection(buyer ? { ...buyer, balance: null } : null, currency, total) ??
    (overLimit ? `Steam lets your buy orders add up to ten times your wallet (${money((buyer?.balance ?? 0) * 10, currency)}).` : null);
  const buysAtOnce = each !== null && lowest !== null && each >= lowest;
  const short = buysAtOnce && buyer?.balance != null && total > buyer.balance;
  const busy = phase.at === "sending" || phase.at === "confirming";

  return (
    <Modal title={buyNow ? "Buy" : "Place a buy order"} onClose={busy ? () => undefined : onClose} width={480}>
      <div className="flex items-center gap-3">
        <ItemIcon src={iconUrl} size={56} />
        <div className="min-w-0">
          <div className="truncate text-[15px] font-medium">{name}</div>
          <div className="truncate text-[12px] text-muted">{hashName}</div>
        </div>
      </div>

      {phase.at === "done" ? (
        <div className="mt-4">
          {status && status.bought > 0 ? (
            <Callout tone="ok">
              <div className="font-medium">
                Bought {status.bought} of {count}
                {status.paidText ? ` for ${status.paidText}` : ""}
              </div>
              <div className="mt-1 text-muted">
                {status.remaining > 0 && status.active ? `The order stays open for the other ${status.remaining}. ` : ""}What you bought is in your CS2 inventory.
              </div>
            </Callout>
          ) : (
            <Callout tone="ok">
              <div className="font-medium">The order is placed</div>
              <div className="mt-1 text-muted">
                {status
                  ? "Nothing sells at your price right now. The order stays open and buys as soon as someone lists at or below it; it is under My orders, where it can be cancelled."
                  : "Looking whether it buys right away…"}
              </div>
            </Callout>
          )}
          <div className="mt-4 flex justify-end">
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      ) : phase.at === "confirming" ? (
        <div className="mt-4">
          <Waiting buyer={buyer} tries={phase.tries} onGiveUp={giveUp} />
        </div>
      ) : phase.at === "unsure" ? (
        <Unsure
          why={phase.why}
          then="The order was sent, and it may have been placed all the same. Look under My orders, and at your wallet, before placing it again."
          steamId={steamId}
          before={before.current}
          onClose={onClose}
        />
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <label className="text-[12px] text-muted">
              Most you pay for one{knownCurrency !== null ? `, in ${currencyCode(knownCurrency)}` : ""}
              <input
                className={`${inputClass} num mt-1 w-full`}
                inputMode="decimal"
                value={price}
                disabled={busy}
                onChange={(e) => setPrice(e.target.value)}
                aria-label="Most you pay for one"
              />
            </label>
            <label className="text-[12px] text-muted">
              How many
              <input
                className={`${inputClass} num mt-1 w-full`}
                inputMode="numeric"
                value={quantity}
                disabled={busy}
                onChange={(e) => setQuantity(e.target.value)}
                aria-label="How many"
              />
            </label>
          </div>
          <div className="mt-2 text-[12px] text-muted">
            {depth ? (
              <>
                Cheapest for sale: <span className="num">{money(depth.lowestSell, depth.currency)}</span>. Highest offer so far:{" "}
                <span className="num">{money(depth.highestBuy, depth.currency)}</span>. The price you offer includes Steam's fees.
              </>
            ) : (
              "The price you offer includes Steam's fees."
            )}
          </div>
          <div className="mt-3 rounded-lg border border-line bg-well/40 px-4 py-2 text-[13px]">
            <Line strong label={count > 1 ? `Up to, for ${count}` : "Up to"} value={each !== null && count > 0 && knownCurrency !== null ? money(total, currency) : "—"} />
          </div>
          <div className="mt-2 text-[12px] text-muted">
            {badInput ??
              (buysAtOnce
                ? "At this price the order buys right away, at the cheapest price there is, and gives back the difference."
                : "At this price the order waits until someone sells for it. It can be cancelled any time under My orders.")}{" "}
            {buyer ? (
              buyer.balance !== null ? (
                <>
                  Wallet: <span className="num">{money(buyer.balance, buyer.currency)}</span>.
                </>
              ) : null
            ) : asked ? (
              "The wallet couldn't be read, so no order can be placed right now."
            ) : (
              "Reading the wallet…"
            )}
          </div>
          {short && !no && (
            <div className="mt-3">
              <Callout tone="run">Your wallet has less than this order would cost, so it can only buy once there is enough in it.</Callout>
            </div>
          )}
          {phase.at === "refused" && (
            <div className="mt-3">
              <Callout tone="bad">
                <div className="font-medium">Not placed</div>
                <div className="mt-1">{phase.why}</div>
              </Callout>
            </div>
          )}
          {no && phase.at !== "refused" && (
            <div className="mt-3">
              <Callout tone="bad">{no}</Callout>
            </div>
          )}
          <div className="mt-4">
            <Agree checked={agreed} onChange={setAgreed} />
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            {phase.at === "refused" ? (
              <Button onClick={back}>Back</Button>
            ) : (
              <Button
                variant="primary"
                busy={phase.at === "sending"}
                disabled={!buyer || !agreed || !!badInput || !!no}
                onClick={() => {
                  before.current = buyer?.balance ?? null;
                  void start();
                }}
              >
                {buysAtOnce ? `Buy ${count > 1 ? `${count} ` : ""}for up to ${money(total, currency)}` : "Place the order"}
              </Button>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}
