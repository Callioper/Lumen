import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.ts';
import { academicNotices, noticeHits, setWanted, type Notice } from '../server/content/notices.ts';
import { validateBooking, saveBooking } from '../server/content/booking.ts';

const notice = (o: Partial<Notice>): Notice => ({ kind: '讲座', name: '', date: '', end: '', deadline: '', place: '', organizer: '', speakers: [], contact: '', summary: '', online: '', live: '', ...o });

function setup() {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO feed (id, url, title) VALUES (1, 'https://a/feed', '某公众号')").run();
  const add = db.prepare('INSERT INTO entry (id, feed_id, guid, title, content, published, is_read) VALUES (?, 1, ?, ?, ?, ?, 0)');
  const put = db.prepare('INSERT INTO extract (entry_id, kind, version, data, at) VALUES (?, ?, 1, ?, 0)');
  const now = Math.floor(Date.now() / 1000);
  add.run(1, 'g1', '讲座预告', '<p>正文</p>', now);
  add.run(2, 'g2', '会议通知', '<p>正文</p>', now);
  put.run(1, 'notice', JSON.stringify([notice({ name: '媒介考古学的方法', date: '2026-11-20', summary: '从基特勒谈起' })]));
  put.run(2, 'notice', JSON.stringify([notice({ kind: '会议', name: '宋代词学研讨会', date: '2026-11-25' })]));
  return db;
}
const NOW = new Date(2026, 10, 5);

test('想听 marks an event by its name and date, survives a reread, and can be listed alone', () => {
  const db = setup();
  const first = academicNotices(db, { kind: '', past: false, now: NOW });
  assert.equal(first.wanted, 0);
  const talk = first.items.find((v) => v.name === '媒介考古学的方法')!;
  assert.equal(talk.wanted, false);
  setWanted(db, talk.key, true, talk.name, talk.date);
  const again = academicNotices(db, { kind: '', past: false, now: NOW });
  assert.equal(again.wanted, 1);
  assert.equal(again.items.find((v) => v.name === '媒介考古学的方法')!.wanted, true);
  assert.deepEqual(academicNotices(db, { kind: '', past: false, wanted: true, now: NOW }).items.map((v) => v.name), ['媒介考古学的方法']);
  setWanted(db, talk.key, false);
  assert.equal(academicNotices(db, { kind: '', past: false, now: NOW }).wanted, 0);
});

test('a booking by hand is kept under one paused 我的预约 feed, its text escaped and its link last', () => {
  const db = openDb(':memory:');
  assert.equal(validateBooking({ text: '  ' }), '贴一段会议或直播的通知文字');
  assert.equal(validateBooking({ text: '讲座', url: 'javascript:alert(1)' }), '链接应为 http(s) 地址');
  const input = validateBooking({ text: '数字人文工作坊\n11月20日 19:00 <腾讯会议> 123 456 789', url: 'https://meeting.tencent.com/dm/x' });
  assert.ok(typeof input !== 'string');
  const a = saveBooking(db, input, 100);
  const b = saveBooking(db, { text: '另一场直播', url: '' }, 100);
  assert.equal(a.title, '数字人文工作坊');
  const rows = db.prepare('SELECT e.feed_id, e.content, e.link, e.is_read, f.title, f.paused FROM entry e JOIN feed f ON f.id = e.feed_id WHERE e.id IN (?, ?) ORDER BY e.id')
    .all(a.id, b.id) as { feed_id: number; content: string; link: string | null; is_read: number; title: string; paused: number }[];
  assert.equal(rows[0].feed_id, rows[1].feed_id);
  assert.deepEqual([rows[0].title, rows[0].paused, rows[0].is_read], ['我的预约', 1, 1]);
  assert.equal(rows[0].content, '<p>数字人文工作坊</p>\n<p>11月20日 19:00 &lt;腾讯会议&gt; 123 456 789</p>\n<p>https://meeting.tencent.com/dm/x</p>');
  assert.equal(rows[1].link, null);
});

test('关注词 are found in the name, summary, speakers and organizer, case aside', () => {
  const n = notice({ name: 'AI 与文学', summary: '讨论基特勒', speakers: ['某某'], organizer: '媒介研究中心' });
  assert.deepEqual(noticeHits(n, ['ai', '基特勒', '媒介', '宋词']), ['ai', '基特勒', '媒介']);
  assert.deepEqual(noticeHits(n, []), []);
});

test('the page tells each event its 关注词 hits', () => {
  const db = setup();
  const page = academicNotices(db, { kind: '', past: false, words: ['媒介', '基特勒'], now: NOW });
  assert.deepEqual(page.items.map((v) => [v.name, v.hits]), [['媒介考古学的方法', ['媒介', '基特勒']], ['宋代词学研讨会', []]]);
});

test('学术动态 kept between requests is worked out again once the AI has read a post, or read one again', () => {
  const db = setup();
  const names = (): string[] => academicNotices(db, { kind: '', past: false, now: NOW }).items.map((v) => v.name).sort();
  assert.deepEqual(names(), ['媒介考古学的方法', '宋代词学研讨会']);
  // A new post read: one row more.
  db.prepare("INSERT INTO entry (id, feed_id, guid, title, content, published, is_read) VALUES (3, 1, 'g3', '工作坊通知', '<p>正文</p>', ?, 0)").run(Math.floor(Date.now() / 1000));
  db.prepare('INSERT INTO extract (entry_id, kind, version, data, at) VALUES (3, ?, 1, ?, 0)').run('notice', JSON.stringify([notice({ kind: '活动', name: '数字人文工作坊', date: '2026-11-28' })]));
  assert.deepEqual(names(), ['媒介考古学的方法', '宋代词学研讨会', '数字人文工作坊']);
  // A post read again (as extract.ts stores it): as many rows as before, a later `at`.
  db.prepare('INSERT OR REPLACE INTO extract (entry_id, kind, version, data, at) VALUES (2, ?, 1, ?, 5)').run('notice', JSON.stringify([notice({ kind: '会议', name: '宋代词学国际研讨会', date: '2026-11-25' })]));
  assert.deepEqual(names(), ['媒介考古学的方法', '宋代词学国际研讨会', '数字人文工作坊']);
  // Read again within the same second as the latest: count and max as they were.
  db.prepare('INSERT OR REPLACE INTO extract (entry_id, kind, version, data, at) VALUES (1, ?, 1, ?, 5)').run('notice', JSON.stringify([notice({ name: '媒介考古学的方法论', date: '2026-11-20' })]));
  assert.deepEqual(names(), ['媒介考古学的方法论', '宋代词学国际研讨会', '数字人文工作坊']);
});
