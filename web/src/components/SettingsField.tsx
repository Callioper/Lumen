// 设置 › 关注领域: the 关注词 (shared with 学术动态 and the lists), 我的学科 and 排除词 that 按领域筛 judges
// by (server/content/field.ts). Saving judges the marked feeds again and says what moved.
import { useState } from 'preact/hooks';
import { app, notify, refreshState, reloadList } from '../store.ts';
import { api, type Settings } from '../api.ts';
import { cx } from '../util.ts';

type FieldResult = { folded: number; unfolded: number };
const split = (text: string): string[] => text.split(/[,，、\n]+/).map((w) => w.trim()).filter(Boolean);

export const fieldNote = (r: FieldResult | undefined): string =>
  !r || (!r.folded && !r.unfolded) ? '' : `；折叠 ${r.folded} 条，展开 ${r.unfolded} 条`;

export function FieldSection() {
  const s = app.value!.settings;
  const subjects = s.ai.allowedTags;
  const [words, setWords] = useState((s.noticeWords ?? []).join('，'));
  const [tags, setTags] = useState<string[]>(s.fieldTags ?? []);
  const [off, setOff] = useState((s.fieldOffWords ?? []).join('，'));
  const marked = (app.value?.feeds ?? []).filter((f) => f.field_filter).map((f) => f.title);
  const flip = (t: string): void => setTags(tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t]);
  const save = async (): Promise<void> => {
    const settings: Partial<Settings> = { noticeWords: split(words), fieldTags: subjects.filter((t) => tags.includes(t)), fieldOffWords: split(off) };
    try {
      const r = await api.saveSettings({ settings }) as { field?: FieldResult };
      notify(`已保存${fieldNote(r.field)}`);
      await refreshState();
      if (r.field) void reloadList();
    } catch (e) {
      notify((e as Error).message, true);
    }
  };
  return (
    <>
      <h4>关注领域</h4>
      <p class="small muted">
        关注词：标题里有这些词的文章在列表里以青色标出，首页「你关注的」按词列出，学术动态里也一样标出。
        按领域筛：在订阅源设置里打开它的源（各学科都发的征稿、会议号），不在你领域的会折叠成一行、不计未读。
        判断顺序：标题有关注词就留；标题有排除词就折叠；其余看 AI 分的学科，在「我的学科」里就留。只看标题，不看摘要。
      </p>
      <label class="block">关注词（逗号或换行隔开）
        <textarea class="input" rows={3} placeholder="人工智能，后人类，海尔斯，媒介" value={words}
          onInput={(e) => setWords((e.currentTarget as HTMLTextAreaElement).value)} /></label>
      <div class="block">
        <span>我的学科（AI 分类标签）</span>
        <div class="field-tags" role="group" aria-label="我的学科">
          {subjects.map((t) => (
            <button key={t} type="button" class={cx('chip', tags.includes(t) && 'on')} aria-pressed={tags.includes(t)} onClick={() => flip(t)}>{t}</button>
          ))}
        </div>
      </div>
      <label class="block">排除词（只在按领域筛的源里起作用；关注词优先）
        <textarea class="input" rows={3} placeholder="经济，法学，马克思主义" value={off}
          onInput={(e) => setOff((e.currentTarget as HTMLTextAreaElement).value)} /></label>
      <div class="row-actions">
        <span class="grow small muted">{marked.length ? `按领域筛的源：${marked.join('、')}` : '还没有源打开按领域筛'}</span>
        <button class="btn primary" onClick={() => void save()}>保存关注领域</button>
      </div>
    </>
  );
}
