// 首页 · 你关注的: unread articles of the last two weeks whose title has a 关注词 (settings.noticeWords),
// by word. The words are the ones 学术动态 marks; 设置 › 关注领域 edits them.
import { useEffect, useState } from 'preact/hooks';
import { api, type ListItem } from '../api.ts';
import { open, feedsById, watchWords, watchOnly, select, settingsOpen } from '../store.ts';
import { ago, cx } from '../util.ts';

const DAYS = 14;
const FETCH = 60;
const SHOWN = 10;

const firstWord = (it: ListItem, words: readonly string[]): string | null => {
  const text = `${it.title}\n${it.title_zh ?? ''}`.toLowerCase();
  return words.find((w) => w && text.includes(w.toLowerCase())) ?? null;
};
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function Title({ text, words }: { text: string; words: readonly string[] }) {
  const re = new RegExp(`(${words.filter(Boolean).map(escapeRe).join('|')})`, 'gi');
  return <>{text.split(re).map((p, i) => (i % 2 ? <mark key={i} class="watch">{p}</mark> : p))}</>;
}

export function Watched() {
  const words = watchWords.value;
  const [rows, setRows] = useState<ListItem[] | null>(null);
  const [only, setOnly] = useState<string | null>(null);
  const key = words.join('\n');
  useEffect(() => {
    if (!words.length) { setRows([]); return; }
    let live = true;
    const since = Math.floor(Date.now() / 1000) - DAYS * 86_400;
    api.entries({ filter: 'unread', watch: 1, since }, undefined, FETCH)
      .then((r) => { if (live) setRows(r.items); }).catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [key]);
  if (!words.length) {
    return (
      <section class="home-watch">
        <h3>你关注的<small>标题带关注词的文章会在这里</small></h3>
        <p class="muted home-empty">还没有关注词。<button class="home-more" onClick={() => { settingsOpen.value = 'fetch'; }}>去 设置 › 关注领域 添上几个 →</button></p>
      </section>
    );
  }
  if (!rows?.length) return null;
  const tagged = rows.map((it) => ({ it, word: firstWord(it, words) })).filter((x): x is { it: ListItem; word: string } => !!x.word);
  const counts = words.map((w) => ({ w, n: tagged.filter((x) => x.word === w).length })).filter((c) => c.n > 0);
  const shown = (only ? tagged.filter((x) => x.word === only) : tagged).slice(0, SHOWN);
  return (
    <section class="home-watch">
      <h3>你关注的<small>近 {DAYS} 天标题带关注词的未读</small><span class="home-count">{tagged.length}{rows.length >= FETCH ? '+' : ''}</span></h3>
      {counts.length > 1 && (
        <nav class="watch-words" aria-label="按关注词">
          <button class={cx('chip', !only && 'on')} onClick={() => setOnly(null)}>全部</button>
          {counts.map((c) => (
            <button key={c.w} class={cx('chip', only === c.w && 'on')} onClick={() => setOnly(only === c.w ? null : c.w)}>{c.w}<small>{c.n}</small></button>
          ))}
        </nav>
      )}
      <ol class="watch-list">{shown.map(({ it, word }) => (
        <li key={it.id}><button onClick={() => void open(it)}>
          <span class="watch-word">{word}</span>
          <b><Title text={it.title_zh || it.title} words={words} /></b>
          <small>{feedsById.value.get(it.feed_id)?.title} · {ago(it.published)}</small>
        </button></li>
      ))}</ol>
      {tagged.length > SHOWN && (
        <button class="home-more" onClick={() => { watchOnly.value = true; void select({ kind: 'all' }); }}>在所有文章里只看关注的 →</button>
      )}
    </section>
  );
}
