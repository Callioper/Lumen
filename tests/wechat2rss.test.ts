import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feedIdOf, isWechatArticle, nicknameOf, bizOf } from '../server/fetch/wechat2rss.ts';

test('the account id is read from the subscription address wechat2rss answers, whatever host it names', () => {
  assert.equal(feedIdOf('http://192.168.0.5:8087/feed/3075422143.xml'), '3075422143');
  assert.equal(feedIdOf('https://w.example/feed/abcDEF12.json'), 'abcDEF12');
  assert.equal(feedIdOf('http://x/list'), null);
});

test('only mp.weixin.qq.com links are WeChat articles, short links included', () => {
  assert.ok(isWechatArticle('https://mp.weixin.qq.com/s/AbCdEf123'));
  assert.ok(isWechatArticle('https://mp.weixin.qq.com/s?__biz=MzA3MTM4MDQwNQ==&mid=1'));
  assert.ok(!isWechatArticle('https://weixin.qq.com.evil.example/s/x'));
  assert.ok(!isWechatArticle('not a url'));
});

test('a short link page names its account: the name, and the biz id that is the feed id', () => {
  const page = 'x var biz = "MzkwMDYxOTYyMQ=="; var nickname = htmlDecode("示例观察室") y';
  assert.equal(bizOf(page), '3900619621');
  assert.equal(nicknameOf(page), '示例观察室');
  assert.equal(nicknameOf('var nickname = htmlDecode("A&amp;B")'), 'A&B');
  assert.equal(bizOf('<html></html>'), null);
  assert.equal(nicknameOf('<html></html>'), null);
});
