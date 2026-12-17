import type { DB } from '../db.ts';

// Feeds that fetch fine but bring nothing new: 设置 › 订阅源 showed them as 正常 (12-17: 51 such
// feeds, every one checked live and the source itself had stopped). Judged against the feed's own
// pace: a daily account quiet for a month is stale, a bimonthly journal is not.
const DAY = 86_400;
const MIN_QUIET_DAYS = 30;       // never stale before this, however busy the feed was
const PACE_FACTOR = 3;           // stale once quiet for this many usual gaps
const PACE_DAYS = 7;             // the usual gap is read from the last this-many publishing days
                                 // (not a time window: a bimonthly has one or two issues in half a year)

export interface StaleFeed {
  id: number;
  quietDays: number | null;      // since the newest entry; null = no entry ever
  usualGap: number | null;       // median days between publishing days; null = too few to tell
}

// Gaps between distinct publishing days: a journal issue lands twenty entries on one day, and
// gaps between entries would read it as a daily feed.
export function usualGap(published: readonly number[]): number | null {
  const days = [...new Set(published.map((p) => Math.floor(p / DAY)))].sort((a, b) => a - b).slice(-PACE_DAYS);
  if (days.length < 3) return null;
  const gaps = days.slice(1).map((d, i) => d - days[i]!).sort((a, b) => a - b);
  const mid = gaps.length >> 1;
  return gaps.length % 2 ? gaps[mid]! : (gaps[mid - 1]! + gaps[mid]!) / 2;
}

export function isStale(quietDays: number | null, gap: number | null): boolean {
  if (quietDays === null) return true;
  return quietDays > Math.max(MIN_QUIET_DAYS, PACE_FACTOR * (gap ?? 0));
}

interface Row { id: number; newest: number | null }

// Only feeds that are running and not failing: paused ones are expected to be quiet, failing ones
// are already under 出错, and lumen:// feeds are Lumen's own lists.
export function staleFeeds(db: DB, now = Math.floor(Date.now() / 1000)): StaleFeed[] {
  const feeds = db.prepare(`SELECT f.id, (SELECT MAX(published) FROM entry e WHERE e.feed_id = f.id) AS newest
    FROM feed f WHERE f.removed = 0 AND f.paused = 0 AND f.error_count = 0 AND f.last_ok_at > 0
      AND f.url NOT LIKE 'lumen://%'`).all() as unknown as Row[];
  const recent = new Map<number, number[]>();
  const rows = db.prepare(`SELECT DISTINCT feed_id, (published / ${DAY}) * ${DAY} AS published FROM entry WHERE published <= ?`)
    .all(now) as { feed_id: number; published: number }[];
  for (const r of rows) {
    const list = recent.get(r.feed_id);
    if (list) list.push(r.published); else recent.set(r.feed_id, [r.published]);
  }
  return feeds.flatMap((f) => {
    const quietDays = f.newest === null ? null : Math.floor((now - Math.min(f.newest, now)) / DAY);
    const gap = usualGap(recent.get(f.id) ?? []);
    return isStale(quietDays, gap) ? [{ id: f.id, quietDays, usualGap: gap }] : [];
  });
}
