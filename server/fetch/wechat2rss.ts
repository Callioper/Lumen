// A pasted WeChat article is subscribed in one step. The article page names its account (its biz id,
// which is the wechat2rss feed id, and its name), so the feed is looked for there first; only an account
// the server does not have yet is added through its /addurl. Calling /addurl for an account it already
// has re-runs that account's update, which its API notes warn against, and on 2026-11-18 such an update
// crashed the server (a script in one article) and left /addurl hanging for minutes.
import type { Settings } from '../config.ts';
import { httpGet, decodeBody } from './http.ts';
import { parseFeed } from './parse.ts';
import { inferView } from './ingest.ts';

export const isWechatArticle = (url: string): boolean => {
  try { return new URL(url).host === 'mp.weixin.qq.com'; } catch { return false; }
};

// 「http://192.168.0.5:8087/feed/3075422143.xml」: the server writes its own RSS_HOST into the answer,
// which need not be where Lumen reaches it; only the account id is taken from it.
export function feedIdOf(data: string): string | null {
  return /\/feed\/([^/?#.]+)\.(?:xml|json)/.exec(data)?.[1] ?? null;
}

const decodeEntities = (s: string): string =>
  s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

// 「var nickname = htmlDecode("文学评论")」 and 「var biz = "MzkwMDYxOTYyMQ=="」 (base64 of the numeric id).
export function nicknameOf(html: string): string | null {
  const m = /var nickname = htmlDecode\("([^"]{1,80})"\)/.exec(html);
  return m ? decodeEntities(m[1]).trim() || null : null;
}

export function bizOf(html: string): string | null {
  const m = /var biz = "([A-Za-z0-9+/=]{4,40})"/.exec(html) ?? /__biz=([A-Za-z0-9+/=]{4,40})/.exec(html);
  if (!m) return null;
  const id = Buffer.from(m[1], 'base64').toString('latin1');
  return /^\d{6,}$/.test(id) ? id : null;
}

const API_TIMEOUT_MS = 20_000;
// After wechat2rss subscribes a new account it fetches its articles, 「一般在1-3秒内完成」 (its API notes).
const FOLLOW_PROBES = 3;
const FOLLOW_PROBE_MS = 2500;
const KIND = '公众号（wechat2rss）';
const kindWith = (note: string): string => `公众号（wechat2rss，${note}）`;

export interface WechatCandidate { url: string; kind: string; title: string; items: number | null; view: string; error?: string }
interface Probe { items: number | null; title: string; view: string; error?: string }

const base = (u: string): string => u.replace(/\/*$/, '/');
// Feeds are kept under wechat2rssBase like every other 公众号; the home address is tried first.
const feedOf = (id: string, s: Settings): string => new URL(`feed/${id}.xml`, base(s.wechat2rssBase)).href;
const lanOf = (feedUrl: string, s: Settings): string =>
  s.wechat2rssLan ? feedUrl.replace(base(s.wechat2rssBase), base(s.wechat2rssLan)) : feedUrl;

async function articleAccount(url: string, s: Settings): Promise<{ id: string | null; name: string | null }> {
  try {
    const res = await httpGet(url, s, { timeoutMs: API_TIMEOUT_MS });
    if (res.status >= 400) return { id: null, name: null };
    const html = decodeBody(res.body, res.headers.get('content-type'));
    return { id: bizOf(html), name: nicknameOf(html) };
  } catch { return { id: null, name: null }; }
}

async function probe(feedUrl: string, s: Settings): Promise<Probe> {
  try {
    const res = await httpGet(lanOf(feedUrl, s), s, { timeoutMs: API_TIMEOUT_MS });
    if (res.status >= 400) return { items: null, title: '', view: inferView(feedUrl), error: `HTTP ${res.status}` };
    const f = await parseFeed(decodeBody(res.body, res.headers.get('content-type')));
    return { items: f.items.length, title: f.title, view: inferView(feedUrl, f.items) };   // its siteUrl is the server's stale RSS_HOST
  } catch (e) {
    return { items: null, title: '', view: inferView(feedUrl), error: (e as Error).message };
  }
}

async function addOnServer(articleUrl: string, s: Settings, token: string): Promise<string> {
  const api = new URL('addurl', base(s.wechat2rssLan || s.wechat2rssBase));
  api.searchParams.set('url', articleUrl);
  api.searchParams.set('k', token);
  let res;
  try {
    res = await httpGet(api.href, s, { timeoutMs: API_TIMEOUT_MS });
  } catch (e) {
    throw new Error(`wechat2rss 没回应（${(e as Error).message}），可能正卡在抓文章上；过几分钟再试`);
  }
  if (res.status >= 400) throw new Error(`wechat2rss 回 HTTP ${res.status}`);
  let answer: { err?: unknown; data?: unknown };
  try { answer = JSON.parse(decodeBody(res.body, res.headers.get('content-type'))) as typeof answer; } catch { throw new Error('wechat2rss 的回答不是 JSON'); }
  if (typeof answer.err === 'string' && answer.err) throw new Error(`wechat2rss：${answer.err}`);
  const id = typeof answer.data === 'string' ? feedIdOf(answer.data) : null;
  if (!id) throw new Error('wechat2rss 没给出订阅地址');
  return feedOf(id, s);
}

// A just-added account: its first articles take a few seconds to come in.
async function probeNew(feedUrl: string, s: Settings): Promise<Probe> {
  let p = await probe(feedUrl, s);
  for (let i = 1; i < FOLLOW_PROBES && !p.items; i++) {
    await new Promise((r) => setTimeout(r, FOLLOW_PROBE_MS));
    p = await probe(feedUrl, s);
  }
  return p;
}

// The one candidate for a pasted WeChat article; null when wechat2rss is not set up.
export async function discoverWechat(url: string, s: Settings, token: string): Promise<WechatCandidate | null> {
  if (!s.wechat2rssBase) return null;
  const acct = await articleAccount(url, s);
  const titled = (p: Probe, at: string): string => acct.name || p.title || at;
  if (acct.id) {
    const feedUrl = feedOf(acct.id, s);
    const p = await probe(feedUrl, s);
    if (p.items) return { url: feedUrl, kind: kindWith('服务器上已有'), ...p, title: titled(p, feedUrl) };
    if (!token) return { url: feedUrl, kind: KIND, ...p, title: titled(p, feedUrl), error: p.error ?? '服务器上还没有这个号；在「设置 → 抓取」填 RSS_TOKEN 就能一步订阅' };
  } else if (!token) {
    return { url, kind: KIND, title: acct.name ?? url, items: null, view: 'article', error: '读不出这篇文章的公众号；在「设置 → 抓取」填 RSS_TOKEN 后由 wechat2rss 来认' };
  }
  let feedUrl: string;
  try {
    feedUrl = await addOnServer(url, s, token);
  } catch (e) {
    const at = acct.id ? feedOf(acct.id, s) : url;
    return { url: at, kind: KIND, title: acct.name ?? at, items: null, view: 'article', error: (e as Error).message };
  }
  const p = await probeNew(feedUrl, s);
  // Risk control may hold the first update back: the subscription stands and its articles come later.
  return { url: feedUrl, kind: kindWith('刚在服务器上订阅'), ...p, title: titled(p, feedUrl) };
}
