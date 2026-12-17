// 按领域筛 (2026-12-17): a feed that posts for every discipline (a scholarly-news account's calls and conferences) is marked
// field_filter, and what it posts outside the reader's field is folded: it comes in read and the list
// shows the run of them as one line. Judged on the title and the AI tags, in this order:
//   a 关注词 in the title keeps it (settings.noticeWords, shared with 学术动态 and the list's marks);
//   an 排除词 in the title folds it (settings.fieldOffWords: 习近平, 经济, 法学 …, only in these feeds);
//   no AI tag yet: it waits, shown as it is, and is judged again when the tags come;
//   a tag among 我的学科 (settings.fieldTags) keeps it, any other folds it.
// The title alone, not the summary: summaries now mention 人工智能 in passing, and a 地方志 meeting was kept for it.
// Nothing is deleted; 展开 shows a folded run, and 不该折叠 keeps one for good (off_field 3).
import type { DB } from '../db.ts';
import { tx } from '../db.ts';
import type { Settings } from '../config.ts';

export interface FieldRules { words: readonly string[]; offWords: readonly string[]; tags: readonly string[]; tagPrefix: string }
export const fieldRules = (s: Pick<Settings, 'noticeWords' | 'fieldTags' | 'fieldOffWords'> & { ai: Pick<Settings['ai'], 'tagPrefix'> }): FieldRules =>
  ({ words: s.noticeWords, offWords: s.fieldOffWords, tags: s.fieldTags, tagPrefix: s.ai.tagPrefix });

// entry.off_field: NULL shown; FOLDED_UNREAD folded and marked read by this; FOLDED_READ folded, already
// read when it was; KEPT the reader said it belongs, never folded again.
export const FOLDED_UNREAD = 1;
export const FOLDED_READ = 2;
export const KEPT = 3;
export const FOLDED_SQL = 'e.off_field IN (1, 2)';

export type Verdict = 'keep' | 'fold' | 'wait';

const has = (text: string, w: string): boolean => !!w && text.includes(w.toLowerCase());

// The 关注词 a title has, as written in settings.
export function wordHits(title: string, titleZh: string | null, words: readonly string[]): string[] {
  const text = `${title}\n${titleZh ?? ''}`.toLowerCase();
  return words.filter((w) => has(text, w));
}

export function fieldVerdict(title: string, titleZh: string | null, tags: readonly string[], rules: FieldRules): Verdict {
  if (wordHits(title, titleZh, rules.words).length) return 'keep';
  const text = `${title}\n${titleZh ?? ''}`.toLowerCase();
  if (rules.offWords.some((w) => has(text, w))) return 'fold';
  const subjects = tags.filter((t) => t.startsWith(rules.tagPrefix)).map((t) => t.slice(rules.tagPrefix.length));
  if (!subjects.length) return 'wait';
  return subjects.some((t) => rules.tags.includes(t)) ? 'keep' : 'fold';
}

interface Row { id: number; title: string; title_zh: string | null; is_read: number; off_field: number | null; field_filter: number; tags: string | null }
const ROW_SQL = `SELECT e.id, e.title, e.title_zh, e.is_read, e.off_field, f.field_filter,
    (SELECT group_concat(t.name, char(31)) FROM tag t WHERE t.entry_id = e.id AND t.source IN ('ai', 'knn')) AS tags
  FROM entry e JOIN feed f ON f.id = e.feed_id`;

// Folds or unfolds one entry to match its verdict; whether it changed. A feed no longer filtered unfolds all.
function settle(db: DB, r: Row, rules: FieldRules, now: number): boolean {
  if (r.off_field === KEPT) return false;
  const v: Verdict = r.field_filter ? fieldVerdict(r.title, r.title_zh, r.tags ? r.tags.split('\x1f') : [], rules) : 'keep';
  const folded = r.off_field === FOLDED_UNREAD || r.off_field === FOLDED_READ;
  if (v === 'fold' && !folded) {
    if (r.is_read) db.prepare('UPDATE entry SET off_field = ? WHERE id = ?').run(FOLDED_READ, r.id);
    else db.prepare('UPDATE entry SET off_field = ?, is_read = 1, read_at = ? WHERE id = ?').run(FOLDED_UNREAD, now, r.id);
    return true;
  }
  if (v !== 'fold' && folded) {
    // What this marked read goes back to unread; what was read before stays read.
    if (r.off_field === FOLDED_UNREAD) db.prepare('UPDATE entry SET off_field = NULL, is_read = 0, read_at = NULL WHERE id = ?').run(r.id);
    else db.prepare('UPDATE entry SET off_field = NULL WHERE id = ?').run(r.id);
    return true;
  }
  return false;
}

// One entry, after it comes in or its tags are written.
export function judgeEntry(db: DB, id: number, rules: FieldRules, now = Math.floor(Date.now() / 1000)): boolean {
  const r = db.prepare(`${ROW_SQL} WHERE e.id = ?`).get(id) as Row | undefined;
  return !!r && (!!r.field_filter || r.off_field === FOLDED_UNREAD || r.off_field === FOLDED_READ) && settle(db, r, rules, now);
}

// Every entry of the filtered feeds, and every folded one (its feed may have been unmarked), judged again:
// after the rules or a feed's mark change. How many were folded and unfolded.
export function judgeAll(db: DB, rules: FieldRules, now = Math.floor(Date.now() / 1000)): { folded: number; unfolded: number } {
  const rows = db.prepare(`${ROW_SQL} WHERE f.field_filter = 1 OR ${FOLDED_SQL}`).all() as unknown as Row[];
  let folded = 0, unfolded = 0;
  tx(db, () => {
    for (const r of rows) {
      const was = r.off_field === FOLDED_UNREAD || r.off_field === FOLDED_READ;
      if (settle(db, r, rules, now)) { if (was) unfolded++; else folded++; }
    }
  });
  return { folded, unfolded };
}

// 不该折叠: the reader keeps one; it comes back unread if folding had marked it read.
export function keepEntry(db: DB, id: number): void {
  db.prepare('UPDATE entry SET is_read = CASE WHEN off_field = ? THEN 0 ELSE is_read END, read_at = CASE WHEN off_field = ? THEN NULL ELSE read_at END, off_field = ? WHERE id = ?')
    .run(FOLDED_UNREAD, FOLDED_UNREAD, KEPT, id);
}

// The ids folded, for the lists built outside SQL (学术动态).
export const foldedIds = (db: DB): Set<number> =>
  new Set((db.prepare(`SELECT e.id FROM entry e WHERE ${FOLDED_SQL}`).all() as { id: number }[]).map((r) => r.id));
