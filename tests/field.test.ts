import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.ts';
import { ingest } from '../server/fetch/ingest.ts';
import { fieldVerdict, judgeEntry, judgeAll, keepEntry, wordHits, foldedIds, type FieldRules } from '../server/content/field.ts';
import { listEntries } from '../server/api/queries.ts';

const RULES: FieldRules = { words: ['人工智能', 'AI', '文学'], offWords: ['经济', '马克思主义'], tags: ['哲学', '媒介研究'], tagPrefix: 'AI:' };

test('a 关注词 in the title keeps it, before an 排除词 and whatever the tags', () => {
  assert.equal(fieldVerdict('人工智能与马克思主义理论研讨会', null, ['AI:政治'], RULES), 'keep');
  assert.equal(fieldVerdict('“守边界”生成式ai隐私合规研讨会', null, [], RULES), 'keep');   // case aside
});

test('an 排除词 folds it even with a tag in the field, and without any tag', () => {
  assert.equal(fieldVerdict('《南昌大学学报》中央经济工作会议精神专题征稿', null, ['AI:哲学'], RULES), 'fold');
  assert.equal(fieldVerdict('第六届当代欧陆马克思主义论坛', null, [], RULES), 'fold');
});

test('otherwise the AI tags decide; with none yet it waits, and other tags than AI ones do not count', () => {
  assert.equal(fieldVerdict('第八届中国现象学青年论坛', null, ['AI:哲学'], RULES), 'keep');
  assert.equal(fieldVerdict('第四届JEEM环境与资源双年会', null, ['AI:政治', 'AI:历史'], RULES), 'fold');
  assert.equal(fieldVerdict('某论坛征稿', null, [], RULES), 'wait');
  assert.equal(fieldVerdict('某论坛征稿', null, ['征稿'], RULES), 'wait');
});

test('only the title is read for 关注词, the Chinese title too', () => {
  assert.deepEqual(wordHits('Posthuman Literature', '后人类文学', RULES.words), ['文学']);
  assert.deepEqual(wordHits('地方志学术年会', null, RULES.words), []);
});

function setup(filtered = 1) {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO feed (id, url, title, view, field_filter) VALUES (1, 'https://example.com/feed', '学术资讯', 'article', ?)").run(filtered);
  const feed = db.prepare('SELECT * FROM feed WHERE id = 1').get() as never;
  const now = Math.floor(Date.now() / 1000);
  const item = (n: number, title: string) => ({ guid: `g${n}`, title, link: `https://example.com/${n}`, author: '', content: '<p>正文</p>',
    published: now - 3600 + n, thumbnail: '', enclosures: [], categories: [] });
  const parsed = (items: unknown[]) => ({ title: '', siteUrl: '', description: '', items } as never);
  const row = (title: string) => db.prepare('SELECT id, is_read, off_field FROM entry WHERE title = ?').get(title) as { id: number; is_read: number; off_field: number | null };
  const tag = (title: string, name: string) => db.prepare("INSERT INTO tag (entry_id, name, source) VALUES (?, ?, 'ai')").run(row(title).id, name);
  return { db, feed, now, item, parsed, row, tag };
}

test('in a filtered feed an 排除词 folds as it comes in; the rest wait for their tags', () => {
  const { db, feed, now, item, parsed, row, tag } = setup();
  ingest(db, feed, parsed([item(1, '《金融评论》2027年经济重点选题'), item(2, '现象学青年论坛'), item(3, '地方志年会')]), { aiEnabled: false, now, field: RULES });
  assert.deepEqual([row('《金融评论》2027年经济重点选题').is_read, row('《金融评论》2027年经济重点选题').off_field], [1, 1]);
  assert.deepEqual([row('现象学青年论坛').is_read, row('现象学青年论坛').off_field], [0, null]);
  // the tags come: one in the field stays, the other folds
  tag('现象学青年论坛', 'AI:哲学');
  tag('地方志年会', 'AI:历史');
  judgeEntry(db, row('现象学青年论坛').id, RULES, now);
  judgeEntry(db, row('地方志年会').id, RULES, now);
  assert.equal(row('现象学青年论坛').off_field, null);
  assert.deepEqual([row('地方志年会').is_read, row('地方志年会').off_field], [1, 1]);
});

test('a feed not filtered is left alone', () => {
  const { db, feed, now, item, parsed, row } = setup(0);
  ingest(db, feed, parsed([item(1, '经济工作会议精神')]), { aiEnabled: false, now, field: RULES });
  assert.deepEqual([row('经济工作会议精神').is_read, row('经济工作会议精神').off_field], [0, null]);
});

test('judging again unfolds what the rules now keep: unread again if folding had marked it read, read if it was before', () => {
  const { db, feed, now, item, parsed, row } = setup();
  ingest(db, feed, parsed([item(1, '经济与人文研讨会'), item(2, '经济史工作坊')]), { aiEnabled: false, now });
  db.prepare('UPDATE entry SET is_read = 1 WHERE title = ?').run('经济史工作坊');
  assert.deepEqual(judgeAll(db, RULES, now), { folded: 2, unfolded: 0 });
  assert.equal(row('经济与人文研讨会').off_field, 1);
  assert.equal(row('经济史工作坊').off_field, 2);
  assert.deepEqual(judgeAll(db, { ...RULES, offWords: [] }, now), { folded: 0, unfolded: 2 });
  assert.deepEqual([row('经济与人文研讨会').is_read, row('经济与人文研讨会').off_field], [0, null]);
  assert.deepEqual([row('经济史工作坊').is_read, row('经济史工作坊').off_field], [1, null]);
});

test('turning the feed off unfolds all it folded', () => {
  const { db, feed, now, item, parsed, row } = setup();
  ingest(db, feed, parsed([item(1, '经济工作会议精神')]), { aiEnabled: false, now, field: RULES });
  db.prepare('UPDATE feed SET field_filter = 0').run();
  judgeAll(db, RULES, now);
  assert.deepEqual([row('经济工作会议精神').is_read, row('经济工作会议精神').off_field], [0, null]);
});

test('不该折叠 keeps one for good: unread again, and never folded after', () => {
  const { db, feed, now, item, parsed, row } = setup();
  ingest(db, feed, parsed([item(1, '数字经济与媒介')]), { aiEnabled: false, now, field: RULES });
  assert.equal(row('数字经济与媒介').off_field, 1);
  keepEntry(db, row('数字经济与媒介').id);
  assert.deepEqual([row('数字经济与媒介').is_read, row('数字经济与媒介').off_field], [0, 3]);
  judgeAll(db, RULES, now);
  assert.equal(row('数字经济与媒介').off_field, 3);
  assert.equal(foldedIds(db).size, 0);
});

test('the list carries off_field, and watch narrows it to titles with a 关注词', () => {
  const { db, feed, now, item, parsed } = setup();
  ingest(db, feed, parsed([item(1, '人工智能文艺工作坊'), item(2, '经济论坛'), item(3, '现象学论坛')]), { aiEnabled: false, now, field: RULES });
  const all = listEntries(db, { filter: 'all' }, undefined, 10);
  assert.deepEqual(all.map((i) => [i.title, i.off_field]), [['现象学论坛', null], ['经济论坛', 1], ['人工智能文艺工作坊', null]]);
  assert.deepEqual(listEntries(db, { filter: 'all', watch: ['人工智能'] }, undefined, 10).map((i) => i.title), ['人工智能文艺工作坊']);
  assert.deepEqual(listEntries(db, { filter: 'all', watch: [] }, undefined, 10), []);
});
