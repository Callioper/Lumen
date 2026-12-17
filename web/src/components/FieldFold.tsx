// 按领域筛 in the lists (server/content/field.ts): a run of entries folded as outside the reader's field shows
// as one line, 「另有 N 条不在你的领域」; opened, each says 不该折叠 to keep it for good.
import type { ComponentChildren } from 'preact';
import { signal } from '@preact/signals';
import { api, type ListItem } from '../api.ts';
import { items, notify, watchWords } from '../store.ts';

export const isFolded = (it: ListItem): boolean => it.off_field === 1 || it.off_field === 2;

// Whether a title has a 关注词: such a row is marked in the list.
export function watched(it: ListItem): boolean {
  const words = watchWords.value;
  if (!words.length) return false;
  const text = `${it.title}\n${it.title_zh ?? ''}`.toLowerCase();
  return words.some((w) => w && text.includes(w.toLowerCase()));
}

export type Segment = { kind: 'item'; it: ListItem } | { kind: 'fold'; key: number; items: ListItem[] };

// The list in order, each run of folded entries made one segment.
export function segments(list: readonly ListItem[]): Segment[] {
  const out: Segment[] = [];
  for (const it of list) {
    const last = out.at(-1);
    if (!isFolded(it)) out.push({ kind: 'item', it });
    else if (last?.kind === 'fold') out[out.length - 1] = { ...last, items: [...last.items, it] };
    else out.push({ kind: 'fold', key: it.id, items: [it] });
  }
  return out;
}

// The runs opened, by their first entry; for this session.
const opened = signal<ReadonlySet<number>>(new Set());
const flip = (key: number): void => {
  const next = new Set(opened.value);
  if (next.has(key)) next.delete(key); else next.add(key);
  opened.value = next;
};

async function keep(it: ListItem): Promise<void> {
  try {
    await api.keepField(it.id);
    // Folding had marked it read only when it was unread before (off_field 1); keeping takes that back.
    items.value = items.value.map((x) => (x.id === it.id ? { ...x, off_field: 3, is_read: it.off_field === 1 ? 0 : x.is_read } : x));
    notify('已保留这一条。同类的以后也想留下，可在 设置 › 关注领域 加关注词或学科');
  } catch (e) {
    notify((e as Error).message, true);
  }
}

export function FoldedRun({ run, render }: { run: ListItem[]; render: (it: ListItem) => ComponentChildren }) {
  const key = run[0].id;
  if (!opened.value.has(key)) {
    return (
      <button class="fold-run" onClick={() => flip(key)} title="按领域筛折叠的（设置 › 订阅源里打开；规则在 设置 › 关注领域）">
        另有 {run.length} 条不在你的领域 · 展开
      </button>
    );
  }
  return (
    <div class="fold-open">
      <button class="fold-run open" onClick={() => flip(key)}>收起这 {run.length} 条</button>
      {run.map((it) => (
        <div class="fold-item" key={it.id}>
          {render(it)}
          <button class="link fold-keep" onClick={(e) => { e.stopPropagation(); void keep(it); }}>不该折叠</button>
        </div>
      ))}
    </div>
  );
}

// A list rendered with its folded runs.
export function WithFolds({ list, render }: { list: readonly ListItem[]; render: (it: ListItem) => ComponentChildren }) {
  return (
    <>
      {segments(list).map((sg) => (sg.kind === 'item' ? render(sg.it) : <FoldedRun key={`fold-${sg.key}`} run={sg.items} render={render} />))}
    </>
  );
}
