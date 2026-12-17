// 周报「本周新书」: what the 新书 board took in over the week, from the 书单 and 书讯 posts that came out in it.
import type { DB } from '../db.ts';
import { newBooks, type NewBook } from '../content/booklists.ts';
import type { Period } from './collect.ts';

const PICKS = 12;            // listed by title; the rest are counted
const TOP_FEEDS = 5;
const ALL = 100_000;         // newBooks pages; the week wants every book

export interface WeeklyBookPick { id: number; title: string; authors: string; publisher: string; date: string; kind: string | null; posts: number }

export interface WeeklyBooks {
  total: number;             // books listed by the week's posts
  posts: number;             // the 书单 and 书讯 that listed them
  inZotero: number | null;   // null: the Zotero library was not read (Zotero closed)
  wished: number;
  kinds: { label: string; n: number }[];
  feeds: { feed: string; n: number }[];
  picks: WeeklyBookPick[];   // not in Zotero, the most recently published first
}

const count = (keys: string[]): { label: string; n: number }[] =>
  [...keys.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map<string, number>())]
    .sort((a, b) => b[1] - a[1]).map(([label, n]) => ({ label, n }));

// 「2026年10月」 sorts after 「2026年」 and both after 「2025年12月」; undated last, and so is a date
// further ahead than any announcement goes (a misprint: 「西周大历史 2029年9月」, 2026-11-18).
const AHEAD_MONTHS = 6;
const dateKey = (date: string, to: number): number => {
  const m = /^(\d{4})年(?:(\d{1,2})月)?$/.exec(date);
  if (!m) return -1;
  const end = new Date(to * 1000);
  const k = +m[1] * 12 + (m[2] ? +m[2] : 0);
  return k > end.getFullYear() * 12 + end.getMonth() + 1 + AHEAD_MONTHS ? -1 : k;
};

export function summarizeWeekBooks(books: readonly NewBook[], p: Period): WeeklyBooks | undefined {
  const week = books.filter((x) => x.from.published >= p.from && x.from.published < p.to);
  if (!week.length) return undefined;
  const picks = week.filter((x) => !x.book.inZotero)
    .map((x, i) => ({ x, i }))
    .sort((a, b) => dateKey(b.x.book.date, p.to) - dateKey(a.x.book.date, p.to) || b.x.posts - a.x.posts || a.i - b.i)
    .slice(0, PICKS)
    .map(({ x }): WeeklyBookPick => ({ id: x.from.id, title: x.book.title, authors: x.book.authors, publisher: x.book.publisher,
      date: x.book.date, kind: x.kind, posts: x.posts }));
  return {
    total: week.length,
    posts: new Set(week.map((x) => x.from.id)).size,
    inZotero: week.some((x) => x.book.inZotero !== null) ? week.filter((x) => x.book.inZotero).length : null,
    wished: week.filter((x) => x.book.wished).length,
    kinds: count(week.flatMap((x) => (x.kind ? [x.kind] : []))),
    feeds: count(week.map((x) => x.from.feed)).slice(0, TOP_FEEDS).map(({ label, n }) => ({ feed: label, n })),
    picks,
  };
}

export function weeklyBooks(db: DB, p: Period): WeeklyBooks | undefined {
  const { books } = newBooks(db, { offset: 0, limit: ALL, byDate: false, recentMonths: 0, notOwned: false });
  return summarizeWeekBooks(books, p);
}
