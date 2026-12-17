import { fieldRules } from '../content/field.ts';
import type { DB } from '../db.ts';
import type { Settings } from '../config.ts';
import { httpGet, decodeBody, describeError, type FetchOptions, type FetchResult } from './http.ts';
import { parseFeed } from './parse.ts';
import { ingest, BACKLOG_WINDOW, type FeedRow } from './ingest.ts';
import { log } from '../log.ts';
import { warmFeedCovers, warmUnreadImages } from '../api/media.ts';
import { isDoubanUrl, isRefusal, takeDoubanTurn, doubanRefused, doubanAnswered, deferredFetchAt } from './doubanpace.ts';

const TICK_MS = 30_000;
const MAX_BACKOFF = 86_400;
const RSSHUB_TIMEOUT_MS = 75_000;
const SLOW_FEED_TIMEOUT_MS = 120_000;

export function resolveFeedUrl(url: string, settings: Settings): string {
  return url.startsWith('rsshub://') ? settings.rsshubBase.replace(/\/$/, '') + '/' + url.slice('rsshub://'.length) : url;
}

// The home-network address of a wechat2rss feed, when one is set and the feed is on the public
// address (wechat2rssBase): the tunnel took 2–9 s a feed and often timed out, the NAS itself
// answers in 0.2–0.4 s (10-27). null for every other feed.
export function lanFeedUrl(url: string, settings: Settings): string | null {
  if (!settings.wechat2rssLan || !settings.wechat2rssBase) return null;
  try {
    const u = new URL(url);
    if (u.origin !== new URL(settings.wechat2rssBase).origin) return null;
    const lan = new URL(settings.wechat2rssLan.replace(/\/*$/, '/'));
    return new URL(u.pathname.replace(/^\//, '') + u.search, lan).href;
  } catch { return null; }
}
// Away from home the home address fails; it is then not tried again for a while, so the feeds
// do not each wait for it before going through the tunnel.
const LAN_RETRY_MS = 5 * 60_000;
const LAN_TIMEOUT_MS = 15_000;
let lanDownUntil = 0;
export const resetLanState = (): void => { lanDownUntil = 0; };

async function getFeed(feed: FeedRow, settings: Settings, opts: FetchOptions & { timeoutMs: number }): Promise<FetchResult> {
  const lan = Date.now() >= lanDownUntil ? lanFeedUrl(feed.url, settings) : null;
  if (lan) {
    try {
      return await httpGet(lan, settings, { ...opts, timeoutMs: Math.min(opts.timeoutMs, LAN_TIMEOUT_MS) });
    } catch (e) {
      // Only a failed connection says the reader is away. A timeout may be Lumen's own: a stalled
      // loop (memory full, 10-27) let the timer run out on a feed that had answered; that one round
      // goes through the tunnel and the next tries home again.
      const timedOut = (e as Error)?.name === 'TimeoutError' || (e as Error)?.name === 'AbortError';
      if (!timedOut) {
        lanDownUntil = Date.now() + LAN_RETRY_MS;
        log.info(`[fetch] wechat2rss 局域网地址连不上（${describeError(e)}），${LAN_RETRY_MS / 60_000} 分钟内改走 ${settings.wechat2rssBase}`);
      }
    }
  }
  return httpGet(resolveFeedUrl(feed.url, settings), settings, opts);
}

const DUE_WINDOW = 200;

export function nextDelay(feed: Pick<FeedRow, 'ttl' | 'error_count'>, settings: Settings, ok: boolean, retryAfter?: number): number {
  const ttl = feed.ttl || settings.defaultTtl;
  if (retryAfter) return Math.min(Math.max(retryAfter, 60), MAX_BACKOFF);
  if (ok) return Math.round(ttl * (0.9 + Math.random() * 0.2));   // jitter spreads load (douban!)
  return Math.min(ttl * 2 ** Math.min(feed.error_count, 5), MAX_BACKOFF);
}

function parseRetryAfter(v: string | null): number | undefined {
  if (!v) return undefined;
  const n = Number(v);
  if (!Number.isNaN(n)) return n;
  const t = Date.parse(v);
  return Number.isNaN(t) ? undefined : Math.max(0, Math.floor((t - Date.now()) / 1000));
}

export interface FetchOutcome { ok: boolean; added: number; error?: string }

export async function fetchFeed(db: DB, feed: FeedRow, settings: Settings): Promise<FetchOutcome> {
  const now = Math.floor(Date.now() / 1000);
  const headers: Record<string, string> = { accept: 'application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, */*;q=0.8' };
  if (feed.etag) headers['if-none-match'] = feed.etag;
  if (feed.last_modified) headers['if-modified-since'] = feed.last_modified;
  const done = (ok: boolean, err: string | null, retryAfter?: number, extra: Record<string, unknown> = {}): void => {
    const errorCount = ok ? 0 : feed.error_count + 1;
    const delay = nextDelay({ ...feed, error_count: errorCount }, settings, ok, retryAfter);
    db.prepare(`UPDATE feed SET last_fetch_at = ?, next_fetch_at = ?, error_count = ?, last_error = ?,
      last_ok_at = CASE WHEN ? THEN ? ELSE last_ok_at END,
      etag = COALESCE(?, etag), last_modified = COALESCE(?, last_modified),
      site_url = COALESCE(site_url, ?), icon_url = COALESCE(?, icon_url),
      title = CASE WHEN title = url AND ? <> '' THEN ? ELSE title END WHERE id = ?`)
      .run(now, now + delay, errorCount, err, ok ? 1 : 0, now,
        (extra.etag as string) ?? null, (extra.lastModified as string) ?? null,
        // The feed's image as it gives it now: a person's avatar changes, and the icon follows (api/media.ts).
        (extra.siteUrl as string) || null, (extra.image as string) || null,
        // A feed added by its address alone is titled with it until the feed names itself.
        (extra.title as string) ?? '', (extra.title as string) ?? '', feed.id);
  };
  try {
    const isRsshub = feed.url.startsWith('rsshub://');
    // The bridge renders some routes in a headless browser; it gives up at 60s itself.
    // A feed that timed out last time gets a longer budget: wechat2rss serves 5MB files
    // through a slow tunnel, so the default is too short for it but fine for everything else.
    const timedOut = feed.error_count > 0 && /超时/.test(feed.last_error ?? '');
    const timeoutMs = Math.max(isRsshub ? RSSHUB_TIMEOUT_MS : settings.fetchTimeoutMs, timedOut ? SLOW_FEED_TIMEOUT_MS : 0);
    const res = await getFeed(feed, settings, { headers, timeoutMs });
    const douban = isDoubanUrl(feed.url);
    if (douban && res.status < 400) doubanAnswered();
    if (res.status === 304) { done(true, null); return { ok: true, added: 0 }; }
    if (res.status >= 400) {
      // The bridge answers failures with a plain-text reason worth surfacing.
      const reason = isRsshub ? decodeBody(res.body, res.headers.get('content-type')).split('\n')[0].slice(0, 160) : '';
      const err = `HTTP ${res.status}${reason ? ' ' + reason : ''}`;
      // 豆瓣 refusing this address is not the feed's fault: all of 豆瓣 waits (doubanpace.ts), and the
      // feed is tried again some time after, without its error count growing.
      if (douban && isRefusal(res.status, reason)) {
        doubanRefused();
        db.prepare('UPDATE feed SET last_fetch_at = ?, next_fetch_at = ?, last_error = ? WHERE id = ?').run(now, deferredFetchAt(), err, feed.id);
        return { ok: false, added: 0, error: err };
      }
      done(false, err, res.status === 429 || res.status === 503 ? parseRetryAfter(res.headers.get('retry-after')) : undefined);
      return { ok: false, added: 0, error: err };
    }
    const parsed = await parseFeed(decodeBody(res.body, res.headers.get('content-type')));
    const added = ingest(db, feed, parsed, { aiEnabled: settings.ai.enabled, retention: BACKLOG_WINDOW, muteWords: settings.muteWords, field: fieldRules(settings) });
    done(true, null, undefined, {
      etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified'),
      siteUrl: parsed.siteUrl, image: parsed.image, title: parsed.title.trim(),
    });
    return { ok: true, added };
  } catch (e) {
    const err = describeError(e);
    done(false, err);
    return { ok: false, added: 0, error: err };
  }
}

export class Scheduler {
  private running = new Set<number>();
  private hostLoad = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private db: DB;
  private getSettings: () => Settings;
  private onAdded: () => void;

  constructor(db: DB, getSettings: () => Settings, onAdded: () => void) {
    this.db = db;
    this.getSettings = getSettings;
    this.onAdded = onAdded;
  }

  start(): void {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  get busy(): number { return this.running.size; }

  private host(feed: FeedRow): string {
    try { return new URL(resolveFeedUrl(feed.url, this.getSettings())).host; } catch { return '?'; }
  }

  async tick(): Promise<void> {
    const settings = this.getSettings();
    const slots = settings.fetchConcurrency - this.running.size;
    if (slots <= 0) return;
    const now = Math.floor(Date.now() / 1000);
    // Read well past the free slots: when the earliest due are all on one host (a hundred rsshub:// feeds
    // after a restart), a window of slots × 4 held only those, and the other feeds waited behind them.
    const due = this.db.prepare('SELECT * FROM feed WHERE paused = 0 AND next_fetch_at <= ? ORDER BY next_fetch_at LIMIT ?')
      .all(now, Math.max(slots * 4, DUE_WINDOW)) as unknown as FeedRow[];
    let started = 0;
    for (const feed of due) {
      if (started >= slots) break;
      if (this.running.has(feed.id)) continue;
      const host = this.host(feed);
      if ((this.hostLoad.get(host) ?? 0) >= settings.perHostConcurrency) continue;
      // 豆瓣 feeds one at a time, spaced out with every other request of 豆瓣 (doubanpace.ts).
      if (isDoubanUrl(feed.url) && !takeDoubanTurn()) continue;
      started++;
      void this.run(feed, host);
    }
  }

  async run(feed: FeedRow, host = this.host(feed)): Promise<FetchOutcome> {
    this.running.add(feed.id);
    this.hostLoad.set(host, (this.hostLoad.get(host) ?? 0) + 1);
    try {
      const out = await fetchFeed(this.db, feed, this.getSettings());
      if (out.added) {
        log.info(`[fetch] ${feed.title}: +${out.added}`);
        this.onAdded();
        void warmFeedCovers(this.db, feed.id, out.added, this.getSettings()).catch((e) => log.warn(`[img] warm ${feed.title}: ${(e as Error).message}`));
        void warmUnreadImages(this.db, this.getSettings()).catch((e) => log.warn(`[img] 预取文章图片：${(e as Error).message}`));
      }
      else if (!out.ok) log.warn(`[fetch] ${feed.title}: ${out.error}`);
      return out;
    } finally {
      this.running.delete(feed.id);
      this.hostLoad.set(host, (this.hostLoad.get(host) ?? 1) - 1);
      // Keep the pipeline full instead of waiting for the next tick.
      setImmediate(() => void this.tick());
    }
  }

  async refreshNow(feedId?: number): Promise<FetchOutcome | null> {
    if (feedId === undefined) {
      this.db.prepare('UPDATE feed SET next_fetch_at = 0 WHERE paused = 0').run();
      void this.tick();
      return null;
    }
    const feed = this.db.prepare('SELECT * FROM feed WHERE id = ?').get(feedId) as unknown as FeedRow | undefined;
    if (!feed) throw new Error('源不存在');
    if (this.running.has(feed.id)) return { ok: true, added: 0, error: '正在抓取' };
    return this.run(feed);
  }
}
