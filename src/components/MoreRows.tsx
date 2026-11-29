// A long table drawn a part at a time. A thousand rows cost a thousand rows'
// work whenever the table is drawn or laid out (opening the page, sorting,
// taking a search away, every keystroke in one of its boxes): only the first
// part is drawn, and more follows as the end of what is drawn comes near, so
// scrolling through the whole table needs no button.
import { useCallback, useEffect, useRef, useState } from "react";
import { numberText } from "../lib/format";
import { Button } from "./ui";

export const ROWS_AT_A_TIME = 200;

/**
 * How many rows of a long list to draw, and what draws more of them (`all`
 * for every one). `startOver` changing, as with another search, filter or
 * sort, goes back to the first part.
 */
export function useRowLimit(startOver: string, step = ROWS_AT_A_TIME): [number, (all?: boolean) => void] {
  const [held, setHeld] = useState({ key: startOver, limit: step });
  let now = held;
  if (held.key !== startOver) {
    now = { key: startOver, limit: step };
    setHeld(now);
  }
  const more = useCallback((all = false) => setHeld((h) => ({ ...h, limit: all ? Infinity : h.limit + step })), [step]);
  return [now.limit, more];
}

/** What an element scrolls in: the nearest thing around it that scrolls up and down, or nothing for the window itself. */
function scrollerOf(el: Element): Element | null {
  for (let up = el.parentElement; up; up = up.parentElement) {
    const flow = getComputedStyle(up).overflowY;
    if (flow === "auto" || flow === "scroll") return up;
  }
  return null;
}

/**
 * What stands under a list that isn't drawn to its end: how much of it is,
 * and the way to more. `compact` for a narrow list: the button alone.
 */
export function MoreRows({
  drawn,
  total,
  onMore,
  step = ROWS_AT_A_TIME,
  compact = false,
}: {
  drawn: number;
  total: number;
  onMore: (all?: boolean) => void;
  step?: number;
  compact?: boolean;
}) {
  const here = useRef<HTMLDivElement>(null);
  // More rows by themselves once this comes within a screen or so of what is in view. Looked at
  // afresh after each lot, so a tall window is filled without waiting for a scroll.
  useEffect(() => {
    const el = here.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const near = new IntersectionObserver((seen) => seen.some((s) => s.isIntersecting) && onMore(), {
      root: scrollerOf(el),
      rootMargin: "800px 0px",
    });
    near.observe(el);
    return () => near.disconnect();
  }, [onMore, drawn]);
  if (drawn >= total) return null;
  if (compact) {
    return (
      <div ref={here} className="px-3 py-2">
        <Button size="sm" onClick={() => onMore()}>
          Show {numberText(Math.min(step, total - drawn))} more of {numberText(total)}
        </Button>
      </div>
    );
  }
  return (
    <div ref={here} className="mt-3 flex flex-wrap items-center gap-3 text-[12px] text-faint">
      <span>
        The first <span className="num">{numberText(drawn)}</span> of <span className="num">{numberText(total)}</span>. More show as you scroll.
      </span>
      <Button size="sm" onClick={() => onMore()}>
        Show {numberText(Math.min(step, total - drawn))} more
      </Button>
      <Button size="sm" variant="ghost" onClick={() => onMore(true)}>
        Show all
      </Button>
    </div>
  );
}
