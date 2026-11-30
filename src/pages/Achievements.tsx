import { ArrowDown, ArrowUp, EyeOff, Lock, Play, Plus, RotateCcw, Search, ShieldLock, Square, X } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GameArt, GameIcon } from "../components/GameArt";
import { Odometer } from "../components/Odometer";
import {
  Button,
  Callout,
  Empty,
  Field,
  Modal,
  PageHeader,
  Pill,
  Section,
  Select,
  Switch,
  Tabs,
  TextInput,
  cx,
  inputClass,
} from "../components/ui";
import { api, errorText, on } from "../lib/api";
import { clockTime, dateText, plural, timeText, typedNumber, until } from "../lib/format";
import { HiddenNotice } from "../components/HiddenNotice";
import { MoreRows, useRowLimit } from "../components/MoreRows";
import { useAppIds, useHiding } from "../lib/hidden";
import { useNow } from "../lib/hooks";
import { useKept } from "../lib/kept";
import { namesByAppid, useActiveAccount, useApp, useEnsureGames } from "../lib/store";
import type { AchItem, AchView, Account, GameEntry, StatItem } from "../lib/types";

/**
 * The unlock hours, for the pacing sentence. An older IdleKit could save a
 * time half-typed (empty), and then the unlocker keeps to no hours at all:
 * said so, rather than "only between  and ".
 */
function hoursText(start: string, end: string): string {
  const time = /^\d{1,2}:\d{2}$/;
  if (!time.test(start.trim()) || !time.test(end.trim())) return ", at any hour, since the unlock hours in Settings aren't set";
  return `, only between ${timeText(start)} and ${timeText(end)}`;
}

type Tab = "manager" | "unlocker";

export function AchievementsPage() {
  const account = useActiveAccount();
  const [tab, setTab] = useKept<Tab>("achievements.tab", "manager");
  const unlock = useApp((s) => (account ? s.unlock[account.steamId] : undefined));
  if (!account) return null;
  return (
    <div className="pb-10">
      <PageHeader
        title="Achievements"
        sub="Lock and unlock achievements, edit stats, or let the unlocker work through a queue at a human pace."
      />
      {!account.localActive && (
        <div className="mb-5">
          <Callout tone="run">
            <div className="font-medium">Sign in to the Steam client on this PC as {account.accountName || "this account"}</div>
            <div className="mt-1 text-muted">
              Achievements are changed through the Steam client, the same way Steam Achievement Manager does it. Direct
              connections can't change them.
            </div>
          </Callout>
        </div>
      )}
      <div className="mb-5">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: "manager", label: "Manager" },
            { value: "unlocker", label: "Unlocker", count: account.unlockQueue.length },
          ]}
        />
      </div>
      {/* Each account starts afresh: nothing read or opened for one account is shown under another. */}
      {tab === "manager" ? (
        <Manager key={account.steamId} account={account} />
      ) : (
        <Unlocker key={account.steamId} account={account} running={!!unlock?.running} />
      )}
    </div>
  );
}

// ------------------------------------------------------------ manager ---

/** One game in the list on the left; drawn again only when what it shows changes. */
const GameRow = memo(function GameRow({
  appid,
  name,
  open,
  queued,
  onOpen,
}: {
  appid: number;
  name: string;
  /** Its achievements are the ones open. */
  open: boolean;
  queued: boolean;
  onOpen: (appid: number) => void;
}) {
  return (
    <li>
      <button
        onClick={() => onOpen(appid)}
        className={cx(
          "flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-[13px]",
          open ? "bg-raised text-ink" : "text-muted hover:bg-raised/60 hover:text-ink",
        )}
      >
        <GameIcon appid={appid} name={name} size={24} />
        <span className="flex-1 truncate">{name}</span>
        {queued && <span className="lamp" title="In the unlock queue" />}
      </button>
    </li>
  );
});

function Manager({ account }: { account: Account }) {
  const games = useApp((s) => s.games[account.steamId]);
  const achAppid = useApp((s) => s.achAppid);
  const go = useApp((s) => s.go);
  const [query, setQuery] = useKept("achievements.findGame", "");
  useEnsureGames(account.steamId);
  const hiding = useHiding(useAppIds(games));

  // The order doesn't depend on what is searched for: the games are put in order once, and a
  // keystroke only picks from them (a library of thousands was sorted again for every letter).
  const ordered = useMemo(() => {
    const fav = new Set(account.favorites);
    return [...(games ?? [])].sort((a, b) => Number(fav.has(b.appid)) - Number(fav.has(a.appid)) || a.name.localeCompare(b.name));
  }, [games, account.favorites]);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ordered.filter((g) => !hiding.hides(g.appid) && (!q || g.name.toLowerCase().includes(q) || String(g.appid) === q));
  }, [ordered, query, hiding]);
  const queued = useMemo(() => new Set(account.unlockQueue), [account.unlockQueue]);
  // A long list is drawn a part at a time (see MoreRows); another search starts at its top.
  const [limit, showMore] = useRowLimit(query.trim().toLowerCase());
  const open = useCallback((appid: number) => go("achievements", { achAppid: appid }), [go]);

  // A hidden game is not opened either, however this page was reached.
  const selected = games?.find((g) => g.appid === achAppid && !hiding.hides(g.appid)) ?? null;

  return (
    <div className="grid gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
      <div className="flex max-h-[calc(100vh-250px)] flex-col overflow-hidden rounded-xl border border-line bg-panel">
        <div className="border-b border-line p-2.5">
          <label className="relative block">
            <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
            <TextInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a game"
              aria-label="Find a game"
              className="w-full pl-8"
            />
          </label>
        </div>
        <ul className="flex-1 overflow-y-auto py-1">
          {list.slice(0, limit).map((g) => (
            <GameRow key={g.appid} appid={g.appid} name={g.name} open={g.appid === achAppid} queued={queued.has(g.appid)} onOpen={open} />
          ))}
          <MoreRows compact drawn={Math.min(limit, list.length)} total={list.length} onMore={showMore} />
          {games && list.length === 0 && hiding.checking + hiding.unanswered === 0 && (
            <li className="px-3 py-3 text-muted">No games match.</li>
          )}
        </ul>
        <HiddenNotice hiding={hiding} className="border-t border-line p-2.5 text-[13px] text-muted" />
      </div>
      {selected ? (
        <GamePanel key={selected.appid} account={account} game={selected} />
      ) : (
        <Empty title="Pick a game" body="Choose a game on the left to see its achievements and stats." />
      )}
    </div>
  );
}

/**
 * An open achievements list keeps its game running in Steam, so it is closed
 * while IdleKit sits in the tray. This opens it again when the window is back.
 */
function useReopenAfterTray(appid: number, reopen: () => void) {
  const closed = useRef(false);
  const latest = useRef(reopen);
  latest.current = reopen;
  useEffect(() => {
    const offs = [
      on("ach://closed", (appids) => {
        if (appids.includes(appid)) closed.current = true;
      }),
      on("window://shown", () => {
        if (!closed.current) return;
        closed.current = false;
        latest.current();
      }),
    ];
    return () => {
      for (const off of offs) void off.then((stop) => stop());
    };
  }, [appid]);
}

function GamePanel({ account, game }: { account: Account; game: GameEntry }) {
  const [view, setView] = useState<AchView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sub, setSub] = useKept<"achievements" | "stats">("achievements.sub", "achievements");

  const load = async () => {
    if (!account.localActive) return;
    setLoading(true);
    setError(null);
    try {
      const opened = await api.achOpen(account.steamId, game.appid);
      setView(opened);
      // Known when Steam listed them, or said all there is (no warning).
      if (opened.achievements.length > 0 || !opened.warning) useApp.getState().noteAchievements(game.appid, opened.achievements.length);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    return () => void api.achClose(game.appid).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.appid, account.localActive]);
  useReopenAfterTray(game.appid, () => void load());

  const inQueue = account.unlockQueue.includes(game.appid);
  const unlocked = view?.achievements.filter((a) => a.achieved).length ?? 0;
  // A game with no achievements has nothing for the unlocker: no queue button
  // (only the one taking it out, if it got in).
  const noAchievements = useApp((s) => s.achCounts[game.appid] === 0);

  return (
    <div className="min-w-0">
      <div className="mb-4 flex items-center gap-4">
        <div className="w-[150px] flex-none overflow-hidden rounded-md border border-line">
          <GameArt appid={game.appid} name={game.name} />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="heading truncate text-[20px] font-semibold leading-tight">{game.name}</h2>
          {view && view.achievements.length > 0 && (
            <div className="mt-1 flex items-center gap-3">
              <span className="text-muted">
                <span className="num text-ink">{unlocked}</span> of <span className="num">{view.achievements.length}</span>{" "}
                unlocked
              </span>
              <div className="h-1 w-40 overflow-hidden rounded-full bg-well">
                <div
                  className="h-full bg-ok"
                  style={{ width: `${view.achievements.length ? (unlocked / view.achievements.length) * 100 : 0}%` }}
                />
              </div>
            </div>
          )}
        </div>
        {(inQueue || !noAchievements) && (
          <Button
            icon={inQueue ? <X size={14} /> : <Plus size={15} />}
            onClick={() => void api.setInList(account.steamId, "unlockQueue", game.appid, !inQueue)}
          >
            {inQueue ? "Remove from unlock queue" : "Add to unlock queue"}
          </Button>
        )}
      </div>

      {!account.localActive ? null : loading && !view ? (
        <div className="rounded-xl border border-line bg-panel px-5 py-8 text-muted">
          Starting the game through Steam to read its achievements…
        </div>
      ) : error ? (
        <Callout tone="bad">
          <div className="font-medium">Couldn't read achievements</div>
          <div className="mt-1 text-muted">{error}</div>
          <div className="mt-3">
            <Button size="sm" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        </Callout>
      ) : view && view.achievements.length === 0 && view.stats.length === 0 ? (
        <Callout>
          <div className="font-medium">No achievements or stats</div>
          <div className="mt-1 text-muted">
            Steam has none for this game, so there is nothing to unlock here. If it got some since, check again.
          </div>
          <div className="mt-3">
            <Button size="sm" onClick={() => void load()}>
              Check again
            </Button>
          </div>
        </Callout>
      ) : view ? (
        <>
          {view.warning && (
            <div className="mb-3 text-[13px] text-faint">{view.warning}</div>
          )}
          <div className="mb-3">
            <Tabs
              value={sub}
              onChange={setSub}
              tabs={[
                { value: "achievements", label: "Achievements", count: view.achievements.length },
                { value: "stats", label: "Stats", count: view.stats.length },
              ]}
            />
          </div>
          {sub === "achievements" ? (
            <AchievementList account={account} appid={game.appid} items={view.achievements} onChanged={load} />
          ) : (
            <StatsTable account={account} appid={game.appid} stats={view.stats} onChanged={load} />
          )}
        </>
      ) : null}
    </div>
  );
}

/**
 * One achievement's row. A row is drawn again only when its own state
 * changes: switching one of five hundred is one row's work.
 */
const AchRow = memo(function AchRow({
  item: a,
  unlocked: s,
  changed,
  first,
  onToggle,
}: {
  item: AchItem;
  /** As it will be: what is pending for it, else what Steam has. */
  unlocked: boolean;
  /** A change to it is pending. */
  changed: boolean;
  first: boolean;
  onToggle: (item: AchItem, unlock: boolean) => void;
}) {
  return (
    <div
      className={cx(
        "flex items-center gap-3.5 px-4 py-2.5",
        !first && "border-t border-line",
        changed && "bg-run-soft",
      )}
    >
      <AchIcon item={a} unlocked={s} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className={cx("truncate", s ? "text-ink" : "text-muted")}>{a.name}</span>
          {a.hidden && (
            <span title="Hidden achievement" className="text-faint">
              <EyeOff size={13} />
            </span>
          )}
        </div>
        <div className="truncate text-[12px] text-faint">
          {a.description || a.apiName}
        </div>
      </div>
      <div className="w-28 flex-none text-right text-[12px] text-faint">
        {a.achieved && a.unlockTime > 0 && !changed ? dateText(a.unlockTime) : changed ? (s ? "Will unlock" : "Will lock") : ""}
      </div>
      <div className="num w-14 flex-none text-right text-[13px] text-muted" title="Players who have it">
        {a.percent != null ? `${a.percent.toFixed(1)}%` : ""}
      </div>
      {a.protected ? (
        <span className="flex w-9 justify-end text-faint" title="Protected: only the game's servers can change this">
          <ShieldLock size={16} />
        </span>
      ) : (
        <Switch label={`${s ? "Lock" : "Unlock"} ${a.name}`} checked={s} onChange={(v) => onToggle(a, v)} />
      )}
    </div>
  );
});

function AchievementList({
  account,
  appid,
  items,
  onChanged,
}: {
  account: Account;
  appid: number;
  items: AchItem[];
  onChanged: () => Promise<void>;
}) {
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useKept<"all" | "locked" | "unlocked">("achievements.filter", "all");
  const [query, setQuery] = useKept("achievements.find", "");
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const run = useApp((s) => s.run);

  const state = (a: AchItem) => (a.apiName in pending ? pending[a.apiName] : a.achieved);
  const toggle = useCallback(
    (a: AchItem, v: boolean) =>
      setPending((p) => {
        const n = { ...p };
        if (v === a.achieved) delete n[a.apiName];
        else n[a.apiName] = v;
        return n;
      }),
    [],
  );
  const setAll = (v: boolean) =>
    setPending(() => {
      const n: Record<string, boolean> = {};
      for (const a of items) if (!a.protected && a.achieved !== v) n[a.apiName] = v;
      return n;
    });

  const q = query.trim().toLowerCase();
  const shown = items.filter((a) => {
    const s = state(a);
    if (filter === "locked" && s) return false;
    if (filter === "unlocked" && !s) return false;
    return !q || a.name.toLowerCase().includes(q) || a.description.toLowerCase().includes(q) || a.apiName.toLowerCase().includes(q);
  });
  const changes = Object.entries(pending);
  const toUnlock = changes.filter(([, v]) => v).length;

  // A game with stats but no achievements: nothing to search, switch or reset.
  if (items.length === 0) {
    return <div className="rounded-xl border border-line bg-panel px-4 py-6 text-muted">This game has no achievements.</div>;
  }

  return (
    <div className="pb-16">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative">
          <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <TextInput
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search achievements"
            aria-label="Search achievements"
            className="w-64 pl-8"
          />
        </label>
        <Select
          label="Show"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "locked", label: "Locked" },
            { value: "unlocked", label: "Unlocked" },
          ]}
        />
        <div className="ml-auto flex gap-2">
          <Button size="sm" onClick={() => setAll(true)}>
            Unlock all
          </Button>
          <Button size="sm" onClick={() => setAll(false)}>
            Lock all
          </Button>
          <Button size="sm" variant="danger" icon={<RotateCcw size={13} />} onClick={() => setConfirmReset(true)}>
            Reset…
          </Button>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-line bg-panel">
        {shown.map((a, i) => (
          <AchRow key={a.apiName} item={a} unlocked={state(a)} changed={a.apiName in pending} first={i === 0} onToggle={toggle} />
        ))}
        {shown.length === 0 && <div className="px-4 py-6 text-muted">No achievements match.</div>}
      </div>

      {changes.length > 0 && (
        <div className="sticky bottom-4 mt-4 flex items-center gap-3 rounded-xl border border-line-strong bg-panel px-4 py-3 shadow-2xl">
          <span className="text-[13px]">
            <span className="num">{changes.length}</span> pending: unlock <span className="num">{toUnlock}</span>, lock{" "}
            <span className="num">{changes.length - toUnlock}</span>
          </span>
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" onClick={() => setPending({})}>
              Discard
            </Button>
            <Button
              variant="primary"
              busy={busy}
              onClick={async () => {
                setBusy(true);
                const r = await run(null, () =>
                  api.achApply(
                    account.steamId,
                    appid,
                    changes.map(([apiName, achieved]) => ({ apiName, achieved })),
                  ),
                );
                if (r) {
                  const failed = Object.values(r.results).filter((ok) => !ok).length;
                  useApp
                    .getState()
                    .toast(
                      failed ? `${plural(failed, "change")} ${failed === 1 ? "was" : "were"} refused by Steam` : `Applied ${plural(changes.length, "change")}`,
                      failed ? "error" : "ok",
                    );
                  setPending({});
                  await onChanged();
                }
                setBusy(false);
              }}
            >
              Apply changes
            </Button>
          </div>
        </div>
      )}

      {confirmReset && (
        <Modal title="Reset this game's stats?" onClose={() => setConfirmReset(false)}>
          <ResetConfirm
            onCancel={() => setConfirmReset(false)}
            onConfirm={async (withAch) => {
              await run("Stats reset", () => api.achResetAll(account.steamId, appid, withAch));
              setConfirmReset(false);
              await onChanged();
            }}
          />
        </Modal>
      )}
    </div>
  );
}

function ResetConfirm({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: (withAch: boolean) => Promise<void> }) {
  const [withAch, setWithAch] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted">
        Every stat for this game goes back to its default value. This can't be undone, and Steam keeps no backup.
      </p>
      <label className="flex items-center gap-3">
        <Switch label="Also lock every achievement" checked={withAch} onChange={setWithAch} />
        Also lock every achievement
      </label>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="danger"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            await onConfirm(withAch);
            setBusy(false);
          }}
        >
          Reset stats
        </Button>
      </div>
    </div>
  );
}

function AchIcon({ item, unlocked }: { item: AchItem; unlocked: boolean }) {
  const [failed, setFailed] = useState(false);
  const url = unlocked ? item.iconUrl : item.iconGrayUrl || item.iconUrl;
  if (!url || failed) {
    return (
      <span
        className={cx(
          "flex size-9 flex-none items-center justify-center rounded-md border",
          unlocked ? "border-ok/50 bg-ok-soft text-ok" : "border-line bg-well text-faint",
        )}
        aria-hidden="true"
      >
        {unlocked ? <TrophyMark /> : <Lock size={14} />}
      </span>
    );
  }
  return (
    // Fetched as it comes near the part of the list in view: a game with hundreds of
    // achievements doesn't ask Steam for hundreds of pictures at once.
    <img
      src={url}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={cx("size-9 flex-none rounded-md", !unlocked && "opacity-70")}
    />
  );
}

function TrophyMark() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z" />
      <path d="M17 6h3v2a3 3 0 0 1-3 3M7 6H4v2a3 3 0 0 0 3 3" />
    </svg>
  );
}

/** The most a whole-number stat can hold in Steam, either way. */
const INT_MAX = 2_147_483_647;

/**
 * Why a number doesn't fit a stat's rules, or null when it does: past what
 * Steam can hold, outside the stat's range, or lower than it is when it can
 * only go up. Steam would refuse such a value, or the number would be changed
 * on the way.
 */
export function statProblem(s: StatItem, n: number): string | null {
  if (s.kind === "int" ? n < -INT_MAX - 1 || n > INT_MAX : !(Math.abs(n) <= 3.4e38)) return "too large a number for this stat";
  if (s.min != null && n < s.min) return `it can't be less than ${s.min}`;
  if (s.max != null && n > s.max) return `it can't be more than ${s.max}`;
  if (s.incrementOnly && s.value != null && n < s.value) return `it can only go up from ${s.value}`;
  return null;
}

/** The values a stat may take, in words. Steam often sets only one end. */
function statRange(min: number | null, max: number | null): string | null {
  if (min != null && max != null) return `${min} to ${max}`;
  if (min != null) return `${min} or more`;
  if (max != null) return `${max} or less`;
  return null;
}

function StatsTable({
  account,
  appid,
  stats,
  onChanged,
}: {
  account: Account;
  appid: number;
  stats: StatItem[];
  onChanged: () => Promise<void>;
}) {
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const run = useApp((s) => s.run);
  if (stats.length === 0) {
    return <Empty title="No stats to show" body="This game has no stats, or Steam's local stats file for it wasn't found." />;
  }
  // What is typed counts once it is a number of the stat's kind that fits its
  // rules; anything else is pointed out, with why, and never sent.
  const typed = (s: StatItem, v: string) => typedNumber(v, s.kind === "int" ? 0 : 6, true);
  const why = (s: StatItem, v: string): string | null => {
    const n = typed(s, v);
    if (n === null) return s.kind === "int" ? "A whole number goes here" : "A number goes here";
    return statProblem(s, n);
  };
  const entries = Object.entries(edits).flatMap(([name, v]) => {
    const s = stats.find((x) => x.name === name);
    return s && v.trim() !== "" ? [{ name, stat: s, value: typed(s, v), problem: why(s, v) }] : [];
  });
  const invalid = entries.filter((e) => e.problem !== null);
  const changed = entries.filter(
    (e): e is { name: string; stat: StatItem; value: number; problem: null } => e.problem === null && e.value !== null && e.value !== e.stat.value,
  );
  return (
    <div className="pb-16">
      <div className="overflow-x-auto rounded-xl border border-line bg-panel">
        <table className="w-full text-left text-[13px]">
          <thead className="border-b border-line text-[12px] text-faint [&_th]:whitespace-nowrap">
            <tr>
              <th className="px-4 py-2.5 font-normal">Stat</th>
              <th className="px-3 py-2.5 font-normal">Rules</th>
              <th className="px-4 py-2.5 text-right font-normal">Value</th>
            </tr>
          </thead>
          <tbody>
            {stats.map((s) => {
              const v = edits[s.name] ?? (s.value ?? "").toString();
              const rules = [
                s.kind === "int" ? "Whole number" : "Decimal",
                statRange(s.min, s.max),
                s.incrementOnly ? "Can only go up" : null,
              ].filter(Boolean);
              return (
                <tr key={s.name} className="border-t border-line first:border-t-0">
                  <td className="px-4 py-2.5">
                    <div>{s.displayName}</div>
                    <div className="text-[12px] text-faint">{s.name}</div>
                  </td>
                  <td className="px-3 py-2.5 text-[12px] text-muted">{rules.join(", ")}</td>
                  <td className="px-4 py-2.5 text-right">
                    {s.protected ? (
                      <span className="inline-flex items-center gap-2 text-muted" title="Protected: only the game's servers can change this">
                        <span className="num">{s.value ?? "—"}</span>
                        <ShieldLock size={15} />
                      </span>
                    ) : (
                      <input
                        aria-label={`Value for ${s.displayName}`}
                        aria-invalid={v.trim() !== "" && why(s, v) !== null}
                        title={v.trim() !== "" ? (why(s, v) ?? undefined) : undefined}
                        value={v}
                        inputMode="decimal"
                        onChange={(e) => setEdits((x) => ({ ...x, [s.name]: e.target.value }))}
                        className={cx(inputClass, "num w-32 text-right")}
                        style={v.trim() !== "" && why(s, v) !== null ? { borderColor: "var(--color-bad)" } : undefined}
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {(changed.length > 0 || invalid.length > 0) && (
        <div className="sticky bottom-4 mt-4 flex items-center gap-3 rounded-xl border border-line-strong bg-panel px-4 py-3 shadow-2xl">
          <span className="text-[13px]">
            {changed.length > 0 && (
              <>
                <span className="num">{plural(changed.length, "stat")}</span> changed
              </>
            )}
            {invalid.length > 0 && (
              <span className="text-bad">
                {changed.length > 0 ? ". " : ""}
                {invalid.length === 1
                  ? invalid[0].value === null
                    ? `What is typed for ${invalid[0].stat.displayName} isn't a ${invalid[0].stat.kind === "int" ? "whole " : ""}number`
                    : `${invalid[0].stat.displayName}: ${invalid[0].problem}`
                  : `${invalid.length} values don't fit their stats' rules`}
              </span>
            )}
          </span>
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" onClick={() => setEdits({})}>
              Discard
            </Button>
            <Button
              variant="primary"
              busy={busy}
              disabled={invalid.length > 0 || changed.length === 0}
              onClick={async () => {
                setBusy(true);
                const payload = changed.map(({ name, stat, value }) => ({ name, type: stat.kind === "int" ? "int" : "float", value }));
                const r = await run(null, () => api.achSetStats(account.steamId, appid, payload));
                if (r) {
                  const failed = Object.values(r.results).filter((ok) => !ok).length;
                  useApp.getState().toast(failed ? `${plural(failed, "stat")} ${failed === 1 ? "was" : "were"} refused by Steam` : "Stats saved", failed ? "error" : "ok");
                  setEdits({});
                  await onChanged();
                }
                setBusy(false);
              }}
            >
              Save stats
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

// ----------------------------------------------------------- unlocker ---

function Unlocker({ account, running }: { account: Account; running: boolean }) {
  const status = useApp((s) => s.unlock[account.steamId]);
  const settings = useApp((s) => s.settings)!;
  useEnsureGames(account.steamId);
  const games = useApp((s) => s.games[account.steamId]);
  const run = useApp((s) => s.run);
  const go = useApp((s) => s.go);
  const now = useNow(1000, running);
  const [busy, setBusy] = useState(false);
  const [customize, setCustomize] = useState<number | null>(null);
  const us = settings.unlocker;
  const names = useMemo(() => namesByAppid(games), [games]);
  const nameOf = (appid: number) => names.get(appid) ?? `App ${appid}`;
  const statusOf = (appid: number) => status?.games.find((g) => g.appid === appid);
  const statusGames = status?.games;
  const queue = useMemo(
    () => Array.from(new Set([...account.unlockQueue, ...(running ? (statusGames?.map((g) => g.appid) ?? []) : [])])),
    [account.unlockQueue, running, statusGames],
  );
  // "Hide NSFW games": hidden games stay in the queue and are worked on, unseen.
  const hiding = useHiding(queue);
  const unseen = queue.filter((appid) => hiding.hides(appid)).length;
  const next = status?.games.filter((g) => g.nextAt > now).sort((a, b) => a.nextAt - b.nextAt)[0];

  const orderLabel = { common: "most common first", rare: "rarest first", schema: "in the game's own order" }[us.order];

  return (
    <div className="flex flex-col gap-5">
      <Section>
        <div className="flex flex-wrap items-center gap-6 px-5 py-4">
          <div>
            <Odometer
              text={String(status?.unlocked ?? 0)}
              live={running}
              className={cx("text-[34px] font-semibold", running ? "text-ink" : "text-muted")}
              label={`${status?.unlocked ?? 0} unlocked this run`}
            />
            <div className="mt-1.5 text-[13px] text-muted">unlocked this run</div>
          </div>
          <div className="min-w-0 flex-1">
            {running && next ? (
              <>
                <div className="text-[15px]">
                  {hiding.hides(next.appid) ? (
                    "Next: an achievement in a game that isn't shown"
                  ) : (
                    <>
                      Next: <span className="font-medium">{next.nextName}</span> in {next.name}
                    </>
                  )}
                </div>
                <div className="heading num mt-0.5 text-[24px] text-ink">{until(next.nextAt, now)}</div>
              </>
            ) : running ? (
              <div className="text-[15px]">Loading the next game…</div>
            ) : (
              <div className="text-muted">
                Unlocks one achievement at a time with a random {us.minDelayMinutes}–{us.maxDelayMinutes} minute gap,{" "}
                {orderLabel}
                {us.scheduleEnabled ? hoursText(us.scheduleStart, us.scheduleEnd) : ""}. Protected
                achievements are always skipped.{" "}
                <button className="text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink" onClick={() => go("settings")}>
                  Change pacing
                </button>
              </div>
            )}
          </div>
          {running ? (
            <Button
              variant="danger"
              icon={<Square size={12} fill="currentColor" />}
              busy={busy}
              onClick={async () => {
                setBusy(true);
                await run(null, () => api.unlockStop(account.steamId));
                setBusy(false);
              }}
            >
              Stop unlocker
            </Button>
          ) : (
            <Button
              variant="primary"
              icon={<Play size={13} fill="currentColor" />}
              disabled={account.unlockQueue.length === 0 || !account.localActive}
              busy={busy}
              onClick={async () => {
                setBusy(true);
                await run(null, () => api.unlockStart(account.steamId));
                setBusy(false);
              }}
            >
              Start unlocker
            </Button>
          )}
        </div>
      </Section>

      <HiddenNotice hiding={hiding} className="text-[13px] text-muted" />

      {queue.length === 0 ? (
        <Empty
          title="The unlock queue is empty"
          body="Open a game in the Manager tab and choose Add to unlock queue. Games are unlocked in the order you add them."
        />
      ) : unseen === queue.length ? (
        <p className="text-muted">
          <span className="num text-ink">{unseen}</span> {unseen === 1 ? "game" : "games"} in the queue, not shown here.
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-line bg-panel">
          {queue.filter((appid) => !hiding.hides(appid)).map((appid, i) => {
            const st = statusOf(appid);
            const imported = account.unlockImported[String(appid)]?.length ?? 0;
            const custom = account.unlockOrder[String(appid)]?.length ?? 0;
            const skipped = account.unlockSkip[String(appid)]?.length ?? 0;
            return (
              <div key={appid} className={cx("flex items-center gap-4 px-4 py-3", i > 0 && "border-t border-line")}>
                <span className="num w-5 text-right text-faint">{i + 1}</span>
                <GameIcon appid={appid} name={nameOf(appid)} size={30} />
                <div className="min-w-0 flex-1">
                  <div className="truncate">{nameOf(appid)}</div>
                  <div className="text-[12px] text-faint">
                    {[
                      imported ? `Using imported timing (${imported})` : null,
                      custom ? "Custom order" : null,
                      skipped ? `${skipped} skipped` : null,
                    ]
                      .filter(Boolean)
                      .join(", ") || "Default order and pacing"}
                  </div>
                  {/* What the unlocker has to say about this game: why it failed, or what it waits for. */}
                  {st?.message && (
                    <div className={cx("mt-0.5 text-[12px]", st.status === "error" ? "text-bad" : "text-muted")}>
                      {st.message}
                      {st.status === "waiting" && st.nextAt > now && st.message.startsWith("Outside the unlock hours") ? `; resumes at ${clockTime(st.nextAt)}` : ""}
                    </div>
                  )}
                </div>
                {st && st.total > 0 && (
                  <span className="num text-[13px] text-muted">
                    {st.total - st.remaining} of {st.total}
                  </span>
                )}
                {st && (
                  <Pill
                    tone={st.status === "error" ? "bad" : st.status === "done" ? "ok" : st.status === "queued" ? "neutral" : "run"}
                    lamp={st.status === "waiting" || st.status === "running"}
                  >
                    {{ queued: "Queued", running: "Unlocking", waiting: "Waiting", done: "Done", error: "Error" }[st.status]}
                  </Pill>
                )}
                <Button size="sm" onClick={() => setCustomize(appid)} disabled={!account.localActive}>
                  Customize
                </Button>
                <button
                  aria-label={`Remove ${nameOf(appid)} from the queue`}
                  className="text-faint hover:text-ink"
                  onClick={() => void api.setInList(account.steamId, "unlockQueue", appid, false)}
                >
                  <X size={16} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {unseen > 0 && unseen < queue.length && <p className="-mt-2 text-[13px] text-muted">And {unseen} more in the queue, not shown.</p>}

      {customize !== null && (
        <CustomizeModal account={account} appid={customize} name={nameOf(customize)} onClose={() => setCustomize(null)} />
      )}
    </div>
  );
}

function CustomizeModal({
  account,
  appid,
  name,
  onClose,
}: {
  account: Account;
  appid: number;
  name: string;
  onClose: () => void;
}) {
  const [view, setView] = useState<AchView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<string[]>(account.unlockOrder[String(appid)] ?? []);
  const [defaultOrder, setDefaultOrder] = useState<string[]>([]);
  // Only a reorder by the user becomes a custom order; otherwise imported timing
  // or the settings' order still applies.
  const [touched, setTouched] = useState((account.unlockOrder[String(appid)]?.length ?? 0) > 0);
  const [skip, setSkip] = useState<Set<string>>(new Set(account.unlockSkip[String(appid)] ?? []));
  const [profile, setProfile] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const run = useApp((s) => s.run);
  const imported = account.unlockImported[String(appid)] ?? [];

  const open = useCallback(() => {
    api
      .achOpen(account.steamId, appid)
      .then((v) => {
        setView(v);
        const locked = v.achievements.filter((a) => !a.achieved && !a.protected).map((a) => a.apiName);
        setDefaultOrder(locked);
        setOrder((o) => {
          const stillLocked = new Set(locked);
          const kept = o.filter((x) => stillLocked.has(x));
          const there = new Set(kept);
          return [...kept, ...locked.filter((x) => !there.has(x))];
        });
      })
      .catch((e) => setError(errorText(e)));
  }, [account.steamId, appid]);
  useEffect(() => {
    open();
    return () => void api.achClose(appid).catch(() => undefined);
  }, [open, appid]);
  useReopenAfterTray(appid, open);

  const byName = new Map(view?.achievements.map((a) => [a.apiName, a]) ?? []);
  const move = (i: number, d: -1 | 1) => {
    setTouched(true);
    setOrder((o) => {
      const n = [...o];
      const j = i + d;
      if (j < 0 || j >= n.length) return o;
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });
  };

  return (
    <Modal title={`Unlock plan: ${name}`} onClose={onClose} width={640}>
      {error ? (
        <Callout tone="bad">{error}</Callout>
      ) : !view ? (
        <div className="py-6 text-muted">Reading achievements…</div>
      ) : (
        <div className="flex flex-col gap-5">
          <Field
            label="Copy another player's order and timing"
            hint="Paste a public Steam profile (URL, custom name or SteamID64) that has this game's achievements. The unlocker then follows their order and the gaps between their unlocks."
          >
            <div className="flex gap-2">
              <TextInput
                value={profile}
                onChange={(e) => setProfile(e.target.value)}
                placeholder="https://steamcommunity.com/id/…"
                className="flex-1"
              />
              <Button
                busy={busy === "import"}
                disabled={!profile.trim()}
                onClick={async () => {
                  setBusy("import");
                  const n = await run(null, () =>
                    api.achImportTimings(
                      account.steamId,
                      appid,
                      profile,
                      view.achievements.map((a) => ({ apiName: a.apiName, name: a.name })),
                    ),
                  );
                  if (n !== undefined) useApp.getState().toast(`Imported ${n} unlock times`, "ok");
                  setBusy(null);
                }}
              >
                Import
              </Button>
            </div>
            {imported.length > 0 && (
              <div className="mt-2 flex items-center gap-3 text-[13px] text-muted">
                Using {imported.length} imported unlock times.
                <button
                  className="text-ink underline decoration-line-strong underline-offset-4"
                  onClick={() => void api.achClearImported(account.steamId, appid)}
                >
                  Stop using them
                </button>
              </div>
            )}
          </Field>

          <div>
            <div className="mb-2 text-[13px]">Order and skips</div>
            <div className="mb-2 text-[12px] text-faint">
              A custom order takes priority over imported timing. Unticked achievements are never unlocked by the unlocker.
            </div>
            <div className="max-h-[320px] overflow-y-auto rounded-lg border border-line">
              {order.map((api_, i) => {
                const a = byName.get(api_);
                if (!a) return null;
                const on = !skip.has(api_);
                return (
                  <div key={api_} className={cx("flex items-center gap-2 px-3 py-1.5", i > 0 && "border-t border-line")}>
                    <Switch
                      label={on ? `Skip ${a.name}` : `Include ${a.name}`}
                      checked={on}
                      onChange={(v) =>
                        setSkip((s) => {
                          const n = new Set(s);
                          if (v) n.delete(api_);
                          else n.add(api_);
                          return n;
                        })
                      }
                    />
                    <span className={cx("flex-1 truncate text-[13px]", !on && "text-faint line-through")}>{a.name}</span>
                    <span className="num w-12 text-right text-[12px] text-faint">
                      {a.percent != null ? `${a.percent.toFixed(1)}%` : ""}
                    </span>
                    <button aria-label="Move up" className="text-faint hover:text-ink disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)}>
                      <ArrowUp size={15} />
                    </button>
                    <button
                      aria-label="Move down"
                      className="text-faint hover:text-ink disabled:opacity-30"
                      disabled={i === order.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown size={15} />
                    </button>
                  </div>
                );
              })}
              {order.length === 0 && <div className="px-3 py-4 text-muted">Everything is already unlocked.</div>}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => {
                setOrder(defaultOrder);
                setTouched(false);
                setSkip(new Set());
              }}
            >
              Reset to default
            </Button>
            <Button
              variant="primary"
              busy={busy === "save"}
              onClick={async () => {
                setBusy("save");
                await run("Unlock plan saved", () =>
                  api.achSetPrefs(account.steamId, appid, { order: touched ? order : [], skip: [...skip] }),
                );
                setBusy(null);
                onClose();
              }}
            >
              Save plan
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
