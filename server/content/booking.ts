// 预约 by hand: a meeting or a live stream no feed carried (an invitation pasted from a chat, a link
// someone sent). The text is kept as an entry of a paused 「我的预约」 feed, read at once by the 学术动态
// extractor like any post, and what it finds is marked 预约 (notice_want), so it shows in 学术动态 and
// in a desktop schedule app with the events marked there.
import type { DB } from '../db.ts';
import { tx, newEntryId } from '../db.ts';
import { indexEntry } from '../search.ts';
import { titleHash } from '../fetch/ingest.ts';
import { ensureCategory } from '../clip/web.ts';

const BOOKING_FEED_URL = 'lumen://booking';
const BOOKING_FEED_TITLE = '我的预约';
export const MAX_BOOKING_TEXT = 20_000;
const TITLE_CHARS = 60;

export interface BookingInput { text: string; url: string }

export function validateBooking(b: unknown): BookingInput | string {
  if (!b || typeof b !== 'object') return '请求体应为对象';
  const r = b as Record<string, unknown>;
  const text = typeof r.text === 'string' ? r.text.trim() : '';
  const url = typeof r.url === 'string' ? r.url.trim() : '';
  if (!text) return '贴一段会议或直播的通知文字';
  if (text.length > MAX_BOOKING_TEXT) return '文字太长';
  if (url && !/^https?:\/\/\S+$/i.test(url)) return '链接应为 http(s) 地址';
  return { text, url };
}

const escapeHtml = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function ensureBookingFeed(db: DB): number {
  const found = db.prepare('SELECT id FROM feed WHERE url = ?').get(BOOKING_FEED_URL) as { id: number } | undefined;
  if (found) return found.id;
  const r = db.prepare("INSERT INTO feed (url, title, site_url, category_id, view, paused) VALUES (?, ?, '', ?, 'article', 1)")
    .run(BOOKING_FEED_URL, BOOKING_FEED_TITLE, ensureCategory(db));
  return Number(r.lastInsertRowid);
}

// The first line is the title; every line a paragraph, the link (when given) last, so the extractor
// reads the way in as it would in a post.
export function saveBooking(db: DB, b: BookingInput, now = Math.floor(Date.now() / 1000)): { id: number; title: string } {
  const lines = b.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const title = (lines[0] ?? '').slice(0, TITLE_CHARS);
  const content = [...lines, ...(b.url ? [b.url] : [])].map((l) => `<p>${escapeHtml(l)}</p>`).join('\n');
  return tx(db, () => {
    const feedId = ensureBookingFeed(db);
    const id = newEntryId();
    db.prepare(`INSERT INTO entry (id, feed_id, guid, title, title_hash, link, content, published, is_read, read_at, ai_state)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 0)`)
      .run(id, feedId, `booking:${id}`, title, titleHash(title), b.url || null, content, now, now);
    indexEntry(db, id);
    return { id, title };
  });
}
