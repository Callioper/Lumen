import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.ts';
import { usualGap, isStale, staleFeeds } from '../server/fetch/stale.ts';

const DAY = 86_400;
const NOW = 1_800_000_000;

test('the usual gap counts publishing days, so a journal issue is not read as daily', () => {
  const issue = (d: number) => Array.from({ length: 20 }, (_, i) => NOW - d * DAY + i);
  assert.equal(usualGap([...issue(120), ...issue(60), ...issue(0)]), 60);
  assert.equal(usualGap([NOW, NOW - DAY]), null);   // two days: too few to tell
  // only the last seven publishing days count: a feed that once posted daily, now bimonthly
  const daily = Array.from({ length: 30 }, (_, d) => NOW - (400 + d) * DAY);
  assert.equal(usualGap([...daily, ...[6, 5, 4, 3, 2, 1, 0].flatMap((k) => issue(k * 60))]), 60);
});

test('stale is judged against the feed\'s own pace, never before a month', () => {
  assert.equal(isStale(20, 1), false);
  assert.equal(isStale(40, 1), true);
  assert.equal(isStale(100, 60), false);   // bimonthly journal between issues
  assert.equal(isStale(200, 60), true);
  assert.equal(isStale(null, null), true);
});

test('only running, unfailing, real feeds are listed', () => {
  const db = openDb(':memory:');
  const feed = db.prepare("INSERT INTO feed (id, url, title, view, last_ok_at, paused, error_count) VALUES (?, ?, ?, 'article', ?, ?, ?)");
  feed.run(1, 'https://a.example/feed', '停更', NOW, 0, 0);
  feed.run(2, 'https://b.example/feed', '日更', NOW, 0, 0);
  feed.run(3, 'https://c.example/feed', '暂停', NOW, 1, 0);
  feed.run(4, 'https://d.example/feed', '出错', NOW, 0, 3);
  feed.run(5, 'lumen://booking', '我的预约', NOW, 0, 0);
  feed.run(6, 'https://e.example/feed', '空', NOW, 0, 0);
  const entry = db.prepare("INSERT INTO entry (feed_id, guid, title, link, published) VALUES (?, ?, 't', '', ?)");
  for (const f of [1, 3, 4, 5]) entry.run(f, `old${f}`, NOW - 200 * DAY);
  for (let d = 0; d < 10; d++) entry.run(2, `d${d}`, NOW - d * DAY);
  const got = staleFeeds(db, NOW);
  assert.deepEqual(got.map((f) => f.id).sort(), [1, 6]);
  assert.equal(got.find((f) => f.id === 1)?.quietDays, 200);
  assert.equal(got.find((f) => f.id === 6)?.quietDays, null);
});
