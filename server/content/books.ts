// Books listed in a post, by rule. Two layouts are read, each anchored on its ISBN line:
//   a 联合书单 account: 《书名》 / cover / 作者 著 / 译者 译 / 品牌 | 出版社 / ISBN：… / 定价：… / 推荐语
//   豆瓣式书讯 (most publishers' and societies' accounts): 书名：… / 作者：… / 译者：… / 出版社：… / 出版年 / ISBN / 页数…
// A book whose title cannot be found is left out rather than guessed.
import { isDecorativeImage } from '../clip/clean.ts';

export interface ListedBook {
  title: string;
  cover: string | null;
  authors: string;           // as printed: [美] 尤金·罗根 著
  translators: string;       // 李杨 译
  publisher: string;         // 理想国 | 民主与建设出版社
  date: string;              // 2026年4月, or 2026年 when only the year is printed; '' when none
  isbn: string;              // digits only (an X kept); '' when the post prints none
  subject: string | null;    // the 豆瓣 subject id, when the list comes from a 豆列
  price: string;
  blurb: string;
}

const LOOK_BACK = 10;        // lines from a book's ISBN back to its title
const LOOK_AHEAD = 8;        // labelled lines (页数、定价…) that may follow the ISBN
const BARE_TITLE_CHARS = 40;
const BLURB_LINES = 3;
const BLURB_CHARS = 400;
const IMG = /^\[\[img:(.+)\]\]$/;
// A whole line in 《》, perhaps after a note in brackets: （点击书封图，一键购买）《天桥艺人》
// 「01#《…》」「03｜《…》」: a list numbers its title lines (上海三联, 2026-10).
const TITLE = /^(?:#?\d{1,3}\s*#?[.、．|｜丨]?\s*)?(?:[（(][^）)]{1,20}[）)])?《([^《》]{1,80})》(?:[（(][^）)]{1,12}[）)])?$/;
// 「68.00元」「¥68」 on its own line: the price, never a title.
const PRICE = /^(?:定\s*价\s*[:：]?\s*)?[¥￥]?\s*\d{1,4}(?:\.\d{1,2})?\s*元?$/;
// 「1.《邹韬奋研究（第十三辑）》韬奋纪念馆 编上海三联书店 75.00元 9787542692924」: a list's book in one line.
const ROW = /^(?:\d{1,3}\s*[.、．·]\s*)?《([^《》]{1,80})》\s*(.*?)\s*([¥￥]?\d{1,4}(?:\.\d{1,2})?元)?\s*(97[89]\d{10})$/;
const ISBN = /^ISBN\s*[:：]?\s*([0-9Xx-]{10,17})/;
const LABEL = /^(书名|作者|著者|编者|主编|译者|出版社|出版商|出品方|版本|出版年|出版时间|出版日期|定价|页数|装帧|丛书|副标题|原作名|ISBN)\s*[:：]\s*(.*)$/;
const LABEL_ONLY = /^(?:书名|作者|著者|编者|主编|译者|出版社|出版商|出品方|出版年|定价|丛书|副标题|原作名)\s*[:：]$/;
const TRANSLATOR = /(?:译|翻译|编译|译注|审校)$/;
// 「段义孚 著周尚意译」「刘婷 译松溪出版集团」: a role and what follows it run together on one line.
// 译林、译文 are publishers, not a translator's role.
const RUN_ON = /(\s(?:著|编著|主编|编|译(?![林文]))|(?:著|译(?![林文]))(?=\S.*(?:译|审校|出版社|书店|书局|集团|[|｜丨])))(?=[^\s；;，,、）)])/g;
const PUBLISHER = /[|｜丨]|出版社|出版集团|出版公司|出版中心|书局|书店|书社|印书馆|文献/;   // 书社: 岳麓书社、巴蜀书社
// A heading (基本信息、Publishing Information), a person ([德] 帕特尔) or a sentence is not a title.
const BARE_NOT_TITLE = /[。，！？：:]|信息|简介|Information|^[/／\[［【(（]/;
const PERSON = /^\p{Script=Han}{2,4}$/u;
const BLURB_HEAD = /^(?:About the Book\s*)?(?:[【\[]?(?:内容简介|内容提要|图书简介|简介|推荐语|推荐理由|编辑推荐)[】\]]?\s*[:：]?\s*)?/i;

const decode = (s: string): string => s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

// One line per paragraph, an image on a line of its own; a label left alone on its line takes the next one.
// Animated GIFs are WeChat dividers and banners, never a cover: dropped, so the cover above a title is the
// real one or none (and 豆瓣's then shows; 2026-12-17, 《整合世界》 in a 史学书单 took a divider).
export function postLines(html: string): string[] {
  const lines = decode(html
    .replace(/<img\b[^>]*?\ssrc="([^"]+)"[^>]*>/gi, (_m, src: string) => (isDecorativeImage(src) ? '\n' : `\n[[img:${src}]]\n`))
    .replace(/<\/(?:p|div|h\d|li|section|blockquote)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/(\S)\s*(ISBN\s*[:：])/g, '$1\n$2')                              // 「社会科学文献出版社ISBN：…」
    .replace(/》\s*(?=(?:作者|著者|译者|出版社)\s*[:：])/g, '》\n')               // 「《天桥艺人》作者：岳永逸」
    .split('\n').map((l) => l.replace(/[\s\u200e\u200f]+/g, ' ').trim()).filter(Boolean);
  return lines.flatMap((l, i) => (LABEL_ONLY.test(l) ? [] : i && LABEL_ONLY.test(lines[i - 1]) ? [lines[i - 1] + l] : [l]));
}

// 「中文书名：思维的演化」 over 「英文书名：A Natural History of Human Thinking」 (2026-11): the Chinese one is the title.
const isTitle = (l: string): boolean => TITLE.test(l) || /^(?:中文)?书名\s*[:：]/.test(l);
const titleOf = (l: string): string => (TITLE.exec(l)?.[1] ?? l.replace(/^(?:中文)?书名\s*[:：]\s*/, '').replace(/^《|》$/g, '')).trim();

// 「松溪出版集团 2026 年 9 月」: the date printed after the publisher goes to its own field.
function setPublisher(book: ListedBook, l: string, append = false): void {
  const m = /^(.*?)[\s,，]*(\d{4}\s*(?:年|[-./]).*)$/.exec(l);
  const date = m && m[1] ? dateOf(m[2]) : null;
  const name = date ? m![1] : l;
  if (date) book.date ||= date;
  if (append && book.publisher) book.publisher = `${book.publisher} | ${name}`;
  else book.publisher ||= name;
}

function readMeta(book: ListedBook, l: string): void {
  const img = IMG.exec(l);
  if (img) { book.cover ??= img[1]; return; }
  const label = LABEL.exec(l);
  if (label) {
    const [, key, printed] = label;
    const value = printed.replace(/[,，;；]\s*$/, '');
    if (/作者|著者|编者|主编/.test(key)) book.authors ||= value;
    else if (key === '译者') book.translators ||= value;
    else if (key === '出版社' || key === '出版商' || key === '出品方' || key === '版本') book.publisher = book.publisher ? `${value} | ${book.publisher}` : value;
    else if (key === '定价') book.price ||= value;
    else if (/^出版(?:年|时间|日期)$/.test(key)) book.date ||= dateOf(value) ?? '';
    return;
  }
  const date = dateOf(l);
  if (date) book.date ||= date;
  else if (PRICE.test(l) && /\d/.test(l)) book.price ||= l;
  else if (PAGES_PRICE.test(l)) book.price ||= PAGES_PRICE.exec(l)![1];
  else if (TRANSLATOR.test(l)) book.translators ||= l;
  else if (PUBLISHER.test(l) && !/(?:著|编|撰|绘)$/.test(l)) setPublisher(book, l);
  else if (!book.authors) book.authors = l;
}

// postTitle: a book post with no title line of its own (「新书速递｜《娘家与婆家》」) is named by it.
// A post that prints no ISBN can still be a list (《书名》 lines, each followed by who wrote it), but
// only one that says so in its title: essays' notes and podcasts' show notes read the same way.
// 「15本文化人类学必读经典」「这10本书」: books counted (two or more) or 必读 name a list too (2026-11-18).
export const LIST_POST = /书单|好书榜|好书|新书(?!选读)|书讯|荐书|书目|选书|阅读指南|必读|(?:^|[^\d第])(?:[2-9]|\d{2,3})\s*本[^，。？！]{0,10}(?:书|经典|著作)/;   // 「新书选读」 is an excerpt with notes
// 「孙竹评《双重人格》」: a review, which prints the book's card under its title (a review weekly, 2026-10).
export const REVIEW_POST = /评《[^《》]+》/;
// 「256页，48.00元」
const PAGES_PRICE = /^\d{1,4}\s*页\s*[，,、/\s]\s*([¥￥]?\d{1,4}(?:\.\d{1,2})?\s*元)$/;

// A 豆瓣 书评 (a 豆瓣 review feed, a friend's review): 「isaachan 评论 <a book.douban.com/subject/38923473>动物为什么
// 不得现代病</a>」 at its head names the book and its subject, with no card in the text (2026-11-04).
// The feed's older posts: 「评论: <a …/subject/38480546//>」, the cover's picture ahead of it.
const REVIEW_HEAD = /评论\s*[:：]?\s*<a\s+href="https?:\/\/book\.douban\.com\/subject\/(\d{1,12})\/*"[^>]*>([^<]{1,80})<\/a>/;
const REVIEW_COVER = /<img\s+src="(https?:\/\/img\d*\.doubanio\.com\/view\/subject\/[^"]+)"/;
const REVIEW_HEAD_CHARS = 1200;
function reviewedBook(html: string): ListedBook[] {
  const m = REVIEW_HEAD.exec(html.slice(0, REVIEW_HEAD_CHARS));
  if (!m) return [];
  const book = blank(m[2].trim());
  book.subject = m[1];
  book.cover = REVIEW_COVER.exec(html.slice(0, m.index))?.[1] ?? null;
  return [book];
}

// 「作者 高华鑫」「出版年 2026-9」: 豆瓣's card copied with a space for the colon. Read as 「作者：高华鑫」,
// or the line above the ISBN, 「出版年 2026-9」, was taken for the title (an account's 「每日一书」, 2026-11-01).
const SPACED_LABEL = /^(书名|作者|著者|编者|主编|译者|出版社|出品方|出版年|出版时间|出版日期|定价|页数|装帧|丛书|副标题|原作名)\s+([^\s：:。，/／|｜][^，,]{0,59})$/;
const spacedLabel = (l: string): string => (/[。！？]/.test(l) ? l : l.replace(SPACED_LABEL, '$1：$2'));

export function extractBooks(html: string, postTitle = ''): ListedBook[] {
  const lines = joinedTitles(postLines(html)).map(spacedLabel);
  const isbnRows = [...isbnBooks(lines, postTitle), ...rowBooks(lines)];
  const byIsbn = isbnRows.length ? isbnRows : fieldBooks(lines);
  const listed = byIsbn.length || !LIST_POST.test(postTitle) ? byIsbn : listedBooks(lines);
  const named = listed.length || !(LIST_POST.test(postTitle) || REVIEW_POST.test(postTitle)) ? listed
    : namedBook(lines, postTitle, !LIST_POST.test(postTitle));
  const byline = named.length ? named : bylineBook(lines);
  const card = byline.length ? byline : cardBook(lines);
  const titled = card.length ? card : titledBook(lines, postTitle);
  const books = titled.length ? titled : reviewedBook(html);
  // The same book printed twice in one post (a quote, then its card) is listed once.
  const seen = new Set<string>();
  return books.filter((b) => { const k = b.isbn || b.title.replace(/\s+/g, ''); return !seen.has(k) && !!seen.add(k); });
}

// A book's preface or introduction posted by itself (a reading account, 2026-10): near the top, 「赵月枝 吴畅畅主编：《新闻
// 传播学精读范例》」 and under it 「中国传媒大学出版社，2026年」. Only there: deeper in, such a line is a book cited.
export const BYLINE_BOOK = /^(.{1,40}?(?:主编|编著|著|编|译))\s*[:：]\s*《([^《》]{1,80})》$/;
const BYLINE_HEAD = 6;
function bylineBook(lines: string[]): ListedBook[] {
  for (let i = 0; i < Math.min(lines.length - 1, BYLINE_HEAD); i++) {
    const m = BYLINE_BOOK.exec(lines[i]);
    const under = lines[i + 1];
    if (!m || under.length > BY_LINE_CHARS || !PUBLISHER.test(under) || /[。！？]/.test(under)) continue;
    const book = blank(m[2].trim());
    book.authors = m[1].trim();
    setPublisher(book, under);
    book.cover = coverAbove(lines, i, 0);
    book.blurb = lines.slice(i + 2).filter((l) => !IMG.test(l)).filter((l) => l.length > META_CHARS / 2)
      .slice(0, BLURB_LINES).join('').slice(0, BLURB_CHARS);
    return [book];
  }
  return [];
}

// 「民族志拓边：现代大都市中的权力与抵抗」 / 「[英]麦克·布洛维等 著」 / 「周潇 译」 / 「32开 520页」 / 「2026.9」 /
// 「世纪文景｜上海人民出版社」 / 「109.90元」: a book's card at the top of a post with no ISBN and a title
// that does not say 新书 (a philosophy account, 2026-11-01). Only with an author's line under the title and a
// publisher and a price or a date among the lines after it: an essay does not open so.
// A blurb ends where the post moves on to the author or the contents (「目录」「向下滑动查看更多」 was read into it).
const NEXT_PART = /^(?:目\s*录|作者简介|作者介绍|关于作者|著者简介|译者简介)$/;
const untilHeading = (ls: string[]): string[] => { const k = ls.findIndex((l) => NEXT_PART.test(l)); return k < 0 ? ls : ls.slice(0, k); };
const CARD_HEAD = 6;
const CARD_LINES = 7;
function cardBook(lines: string[]): ListedBook[] {
  for (let i = 0; i < Math.min(lines.length - 2, CARD_HEAD); i++) {
    const title = lines[i];
    const by = lines[i + 1];
    // A line with no Chinese is the original's title under the Chinese one: the card is not this simple.
    if (title.length > BARE_TITLE_CHARS || /[。，！？]/.test(title) || IMG.test(title) || LABEL.test(title) || !/\p{Script=Han}/u.test(title)) continue;
    if (by.length > BY_LINE_CHARS || !ROLE_END.test(by.replace(/\s*\/\s*/g, ' '))) continue;
    const run: string[] = [];
    for (const l of lines.slice(i + 2, i + 2 + CARD_LINES)) {
      if (l.length > BY_LINE_CHARS || /[。！？，]/.test(l)) break;
      if (!(TRANSLATOR.test(l) || SPEC.test(l) || dateOf(l) || PRICE.test(l) || PUBLISHER.test(l) || LABEL.test(l))) break;
      run.push(l);
    }
    if (!run.some((l) => PUBLISHER.test(l)) || !run.some((l) => PRICE.test(l) || !!dateOf(l))) continue;
    const book = blank(title.replace(/^《([^《》]+)》$/, '$1').trim());
    book.authors = by.trim();
    for (const l of run) if (!SPEC.test(l)) readMeta(book, l);
    book.cover = coverAbove(lines, i, 0);
    const after = lines.slice(i + 2 + run.length);
    const intro = after.findIndex((l) => /^(?:内容简介|内容提要|图书简介|简介)$/.test(l));
    book.blurb = untilHeading(after.slice(intro + 1)).filter((l) => !IMG.test(l) && l.length > META_CHARS / 2)
      .slice(0, BLURB_LINES).join('').slice(0, BLURB_CHARS);
    return [book];
  }
  return [];
}

// 「新书速递 | 《鼎革之气》」「新书荐读｜《纸路》：中文首译……」: the title names the new book, though the post
// prints no card the rules above can read (2026-10-29). Taken by that name, with what a citation line
// (「[美]罗伯特·达恩顿，《鼎革之气：……》，张弛 译，……出版社，2026年」) or labels in the post say of it.
// 「新书速递 | 《…》」「《社会反对国家》新书出版」: the marker next to the name; 「关于《奥兰多》……｜新书·文学」 is not.
const NEW_BOOK_TITLE = /(?:新书|新刊书|书讯)[^《]{0,12}《|》[^《]{0,8}(?:新书|新刊书|书讯)/;
const BOOK_EVENT = /分享会|发布会|首发式|座谈|讲座|签售|对谈|沙龙|活动|资讯|一周|周报|书展|赠书|收到/;
const TITLED_LOOK = 60;
const CITATION_CHARS = 160;
function titledBook(lines: string[], postTitle: string): ListedBook[] {
  if (!NEW_BOOK_TITLE.test(postTitle) || BOOK_EVENT.test(postTitle)) return [];
  const named = /《([^《》]{1,80})》/.exec(postTitle.replace(/</g, '〈').replace(/>/g, '〉'))?.[1]?.trim();
  if (!named) return [];
  const key = named.replace(/\s+/g, '');
  const head = lines.slice(0, TITLED_LOOK);
  // the full title, subtitle and all, as the post prints it
  const full = head.map((l) => /《([^《》]{1,80})》/.exec(l)?.[1]?.trim()).find((t) => !!t && t.replace(/\s+/g, '').startsWith(key)) ?? named;
  const book = blank(full);
  const cited = head.find((l) => l.length <= CITATION_CHARS && l.includes(`《${full}》`) && !/。/.test(l) && /出版社|出版集团|出版公司|出版中心|书局|书店|印书馆/.test(l));
  if (cited) {
    let rest = cited.replace(`《${full}》`, ' ');
    // 「本文为《……》（程亚丽 著，商务印书馆，2026年）导言」: what is in the brackets
    if (/^\s*(?:本文|选自|摘自|节选自)/.test(rest)) rest = rest.replace(/^[^（(]*[（(]/, '').replace(/[）)][^（(]*$/, '');
    readListMeta(book, rest.replace(/^\s*[，,]\s*|\s*[，,]\s*(?=[，,])/g, ''));
  }
  else for (const l of head) if (LABEL.test(l) && !/^(?:书名|ISBN)/.test(l)) readMeta(book, l);
  book.cover = head.map((l) => IMG.exec(l)?.[1]).find(Boolean) ?? null;
  return [book];
}

// 「05#《国家为什么会成功：政府禀赋」 / 「与经济兴衰》」: a title the layout broke over two lines.
function joinedTitles(lines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const next = lines[i + 1] ?? '';
    const open = l.lastIndexOf('《') > l.lastIndexOf('》');
    if (open && /^[^《]{1,40}》/.test(next) && l.length + next.length <= 90) { out.push(l + next); i++; } else out.push(l);
  }
  return out;
}

// 「书名：倩女：明末清初中国文学中的幽明与性别」 / 「作者：[美]蔡九迪」 / 「译者: 何博」 / 「出版社: 江苏人民出版社」 /
// 「出版年: 2026-9」 and no ISBN (a publisher account's 每日一书, 2026-11-17): the labelled card read as one with an ISBN is.
// A 书名 line with neither an author nor a publisher labelled under it is a book cited, not a card.
function fieldBooks(lines: string[]): ListedBook[] {
  const out: ListedBook[] = [];
  lines.forEach((l, i) => {
    if (!/^书名\s*[:：]/.test(l)) return;
    const title = titleOf(l);
    if (!title) return;
    const book = blank(title);
    for (let j = i + 1; j < lines.length && LABEL.test(lines[j]) && !/^书名\s*[:：]/.test(lines[j]); j++) readMeta(book, lines[j]);
    if (!book.authors && !book.publisher) return;
    book.cover = coverAbove(lines, i, 0);
    out.push(book);
  });
  return out;
}

function rowBooks(lines: string[]): ListedBook[] {
  return lines.map((l) => ROW.exec(l)).filter((m): m is RegExpExecArray => !!m).map(([, title, who, price, isbn]) => {
    const book = blank(title.trim(), isbn);
    book.price = price ?? '';
    // 「韬奋纪念馆 编上海三联书店」「[荷]约翰·赫伊津哈 著 宋宗澳 译 上海三联书店」: a part ends at its role
    const parts = who.replace(/(编著|主编|著|编|译)(?=\S*(?:出版社|书店|书局|出版集团|印书馆)$)/, '$1\n').replace(/(著|编|译)\s+/g, '$1\n').split('\n')
      .flatMap((x) => x.split(/\s+(?=\S*(?:出版社|书店|书局|出版集团|印书馆)$)/)).map((x) => x.trim()).filter(Boolean);
    for (const part of parts) readMeta(book, part);
    return book;
  });
}

const blank = (title: string, isbn = ''): ListedBook =>
  ({ title, cover: null, authors: '', translators: '', publisher: '', date: '', isbn, subject: null, price: '', blurb: '' });

// 「2026-4」「2025年2月」「2026.04」「2026/1/15」「2025年」: printed every way, shown one way.
const DATE = /^(\d{4})\s*(?:年|[-./])?\s*(?:(\d{1,2})\s*(?:月|[-./]\s*\d{1,2}\s*日?)?)?\s*(?:月|出版)?\s*(?:第\s*\d+\s*版)?\s*(?:第\s*\d+\s*次(?:印刷)?)?$/;
export function dateOf(s: string): string | null {
  const m = DATE.exec(s.trim());
  if (!m || +m[1] < 1900 || +m[1] > 2100 || (m[2] && (+m[2] < 1 || +m[2] > 12))) return null;
  return m[2] ? `${m[1]}年${+m[2]}月` : `${m[1]}年`;
}

// A number (「01」) or a short heading (「书目信息」「新书推介」) may stand between the cover and the title.
const COVER_ABOVE = 4;
const BETWEEN_COVER_AND_TITLE = /^(?:#?\d{1,3}[.、．]?|[^《》：:。，]{1,8})$/;
function coverAbove(lines: string[], title: number, floor: number): string | null {
  for (let j = title - 1; j >= Math.max(floor, title - COVER_ABOVE); j--) {
    const img = IMG.exec(lines[j]);
    if (img) return img[1];
    if (!BETWEEN_COVER_AND_TITLE.test(lines[j])) return null;
  }
  return null;
}

// 「精装 32开 496页」
const SPEC = /^(?:(?:精装|平装|简装|软精装|锁线|裸脊|\d+\s*开|\d+\s*页)[\s/|｜·]*)+$/;
const BY_LINE_CHARS = 40;
const normName = (s: string): string => s.replace(/[\s'’·.]/g, '').toLowerCase();

function isbnBooks(lines: string[], postTitle: string): ListedBook[] {
  const anchors = lines.map((l, i) => (ISBN.test(l) ? i : -1)).filter((i) => i >= 0);
  // 「每日一书 | 自由是一种没治的病」: a book column names its one book after the bar, without 《》.
  const named = /《([^《》]{1,80})》/.exec(postTitle)?.[1]
    ?? /^[^|｜丨]{0,8}书[^|｜丨]{0,8}\s*[|｜丨]\s*([^|｜丨《》]{2,40})$/.exec(postTitle)?.[1].trim();
  // The column's own name, printed in bold over the card (a publisher account's 「每日一书」 with no 书名 line, 10-25),
  // is the part of the post's title before the bar, never the book.
  const column = /^([^|｜丨]{1,16}?)\s*[|｜丨]/.exec(postTitle)?.[1].replace(/\s+/g, '');
  const isColumn = (l: string): boolean => !!column && l.replace(/\s+/g, '') === column;
  const blocks = anchors.map((at, n) => {
    const floor = n ? anchors[n - 1] + 1 : 0;
    for (let j = at - 1; j >= Math.max(floor, at - LOOK_BACK); j--) if (isTitle(lines[j])) return { at, start: j, title: titleOf(lines[j]) };
    // No title line: the bare line above the labelled run (豆瓣 prints the title so), else, for a
    // single-book post, the post's own title.
    let j = at;
    let byLine = false;
    for (; j > Math.max(floor, at - LOOK_BACK); j--) {
      const l = lines[j - 1];
      const role = l.length <= BY_LINE_CHARS && ROLE_END.test(l) && !!l.replace(ROLE_END, '').trim();
      // 「人民出版社」 printed unlabelled among the labels (a publisher account, 2026-11-10) is the publisher, not the title.
      const press = l.length <= BY_LINE_CHARS && PUBLISHER.test(l) && !/[。，！？：:《]/.test(l);
      const translated = l.length <= BY_LINE_CHARS && TRANSLATOR.test(l) && !!l.replace(TRANSLATOR, '').trim();
      if (!(LABEL.test(l) || IMG.test(l) || dateOf(l) || SPEC.test(l) || PRICE.test(l) || role || press || translated)) break;
      byLine ||= role;
    }
    const above = j > floor ? lines[j - 1] : '';
    const run = lines.slice(j, at);
    // 「Mark O'Neill | The Man Who Made China…」: the author, then the title.
    const author = run.map((l) => /^(?:作者|著者)\s*[:：]\s*(.+)$/.exec(l)?.[1].trim()).find(Boolean);
    const piped = /^(.{1,40}?)\s*[|｜]\s*(.{2,120})$/.exec(above);
    if (piped && author && normName(piped[1]) === normName(author)) return { at, start: j - 1, title: piped[2].trim() };
    // A short name above labels that give no author is the author, printed unlabelled.
    const unnamed = !byLine && !run.some((l) => /^(?:作者|著者|编者|主编)\s*[:：]/.test(l));
    // A subtitle's colon is allowed when the author's line follows: 「心术与治道：荀子思想发微」 / 「洪涛 著」.
    const notTitle = byLine ? /[。，！？]|信息|简介|Information|^[/／\[［【(（]|[：:]$/ : BARE_NOT_TITLE;
    if (above && above.length <= BARE_TITLE_CHARS && !notTitle.test(above) && !(unnamed && PERSON.test(above)) && !isColumn(above)) {
      return { at, start: j - 1, title: above };
    }
    if (anchors.length === 1 && named) return { at, start: j - 1, title: named };
    return null;
  }).filter((x): x is { at: number; start: number; title: string } => !!x);
  return blocks.map(({ at, start, title }, n) => {
    const book = blank(title, ISBN.exec(lines[at])![1].replace(/-/g, '').toUpperCase());
    const end = n + 1 < blocks.length ? blocks[n + 1].start : lines.length;
    let after = at + 1;
    const trailing = (l: string): boolean => LABEL.test(l) || /^定\s*价/.test(l) || PRICE.test(l) || !!dateOf(l) || SPEC.test(l)
      || (l.length <= BY_LINE_CHARS && PUBLISHER.test(l) && !/[。！？，]/.test(l));
    while (after < Math.min(end, at + 1 + LOOK_AHEAD) && trailing(lines[after])) after++;
    const meta = [...lines.slice(start + 1, at), ...lines.slice(at + 1, after)];
    for (const l of meta.flatMap((x) => (LABEL.test(x) ? [x] : x.replace(RUN_ON, '$1\n').split('\n')))) readMeta(book, l.replace(/^定\s*价\s*[:：]/, '定价：'));
    book.cover ??= coverAbove(lines, start, n ? blocks[n - 1].at + 1 : 0);
    book.blurb = untilHeading(lines.slice(after, end)).filter((l) => !IMG.test(l) && !LABEL.test(l))
      .map((l) => l.replace(BLURB_HEAD, '')).filter(Boolean).slice(0, BLURB_LINES).join('').slice(0, BLURB_CHARS);
    return book;
  });
}

// 「01《美学中的不满》」「#03」 then 「《电影的色彩》」: a title line in a numbered list.
const LIST_TITLE = /^(?:#?\d{1,3}[.、．)）]?\s*)?《([^《》]{1,80})》(?:[（(][^）)]{1,12}[）)])?$/;
const LIST_NUMBER = /^#?\d{1,3}[.、．]?$/;
const META_LINES = 6;
const META_CHARS = 80;
const MIN_LISTED = 3;        // fewer than this is a review naming a book or two, not a list
const YEAR = /^(?:\d{4}(?:[-.年/]\d{1,2}(?:月)?)?(?:[-–]\d{4})?|\d{4}年)$/;
const ROLE_END = /(?:著|编著|主编|编|撰|绘)$/;     // 「刘绍华 / 著」 reads as 「刘绍华 著」

// 「雅克·朗西埃著，蓝江、李三达译，南京大学出版社，2019」: who, translators and publisher on one line.
function readListMeta(book: ListedBook, line: string): void {
  if (LABEL.test(line)) { readMeta(book, line); return; }
  for (const part of line.replace(/\s*\/\s*(?=(?:著|编|主编|编著|译)$)/, ' ').split(/[，,]\s*/).flatMap((x) => x.replace(RUN_ON, '$1\n').split('\n')).map((x) => x.trim()).filter(Boolean)) {
    const date = dateOf(part);
    if (date) { book.date ||= date; continue; }
    if (YEAR.test(part)) continue;
    if (TRANSLATOR.test(part)) book.translators ||= part;
    // 「朱墨文，郁蓉图」: a picture book's writer, then its illustrator, who is not a publisher.
    else if (book.authors && /^[^，,]{2,12}图$/.test(part) && !PUBLISHER.test(part)) book.authors += ` ${part}`;
    else if (ROLE_END.test(part) || !book.authors && !PUBLISHER.test(part)) book.authors ||= part;
    else if (!/[：:]$/.test(part)) setPublisher(book, part, true);   // 「推荐理由：」 heads what follows
  }
}

// Without 《》: a short line right under the cover whose next line (or the one after, when the title
// is broken at its colon) names the author — 拜德雅's 「封面 / 心术与治道 / 洪涛 著」.
function bareTitleAt(lines: string[], i: number): string | null {
  if (!IMG.test(lines[i - 1] ?? '')) return null;
  const l = lines[i];
  if (l.length > BARE_TITLE_CHARS || /[。！？，]/.test(l) || /信息|Information|^[/／\[［【(（▲]/.test(l)) return null;
  const broken = /[：:]$/.test(l) && (lines[i + 1] ?? '').length <= BARE_TITLE_CHARS;
  const next = lines[i + (broken ? 2 : 1)] ?? '';
  const by = next.replace(/\s*\/\s*/, ' ').trim();
  if (!ROLE_END.test(by) || !by.replace(ROLE_END, '').trim()) return null;
  return broken ? l + lines[i + 1] : l;
}

// One book a post recommends without an ISBN (「好书推荐 | 杨枫著《知识翻译学》」): the line that
// gives the 《》 name of the post's title, with who wrote it or a publisher's label just under it.
const NAMED_META = 6;
// review: a review's card must name a publisher; a web novel's (作者、标签、点评人) is not a book out.
function namedBook(lines: string[], postTitle: string, review = false): ListedBook[] {
  const named = /《([^《》]{1,80})》/.exec(postTitle)?.[1]?.trim();
  if (!named) return [];
  const key = named.replace(/\s+/g, '');
  for (let i = 0; i < lines.length; i++) {
    // A review weekly prints the card's title bare, broken at its colon: 「波斯湾五千年：」 / 「全球史视野下的中东海湾地区」.
    const bare = lines[i].replace(/\s+/g, '');
    const broken = !isTitle(lines[i]) && (bare === `${key}：` || bare === `${key}:`);
    if (titleOf(lines[i]).replace(/\s+/g, '') !== key && !broken) continue;
    const from = i + 1 + (broken ? 1 : 0);
    const meta = lines.slice(from, from + NAMED_META);
    const n = meta.findIndex((l) => !(LABEL.test(l) || (l.length <= BY_LINE_CHARS && (ROLE_END.test(l) || TRANSLATOR.test(l) || (PUBLISHER.test(l) && !/[。！？，]/.test(l)))) || dateOf(l) || PAGES_PRICE.test(l) || PRICE.test(l)));
    const run = n < 0 ? meta : meta.slice(0, n);
    if (!run.some((l) => ROLE_END.test(l) || /^(?:作者|著者|出版社)\s*[:：]/.test(l))) continue;
    const book = blank(broken ? `${lines[i].trim()}${lines[i + 1].trim()}` : named);
    for (const l of run) readMeta(book, l);
    if (review && !book.publisher) continue;
    book.cover = coverAbove(lines, i, 0);
    const after = from + run.length;
    book.blurb = lines.slice(after).filter((l) => !IMG.test(l) && !LABEL.test(l)).map((l) => l.replace(BLURB_HEAD, ''))
      .filter((l) => l.length > META_CHARS / 2).slice(0, BLURB_LINES).join('').slice(0, BLURB_CHARS);
    return [book];
  }
  return [];
}

// 「《幻觉之战》，[德]弗里茨·费舍尔著，葛汉文译，商务印书馆2026年7月第一版，198.00元」: the whole card on the
// title's line (中华读书报's 月度好书榜, 2026-11: none of its 20 books was read). An edition note in brackets
// after the name is left out of the title.
const INLINE_TITLE = /^(?:#?\d{1,3}[.、．)）]?\s*)?《([^《》]{1,80})》(?:[（(][^）)]{1,12}[）)])*[，,]\s*([^。！？]{4,160})$/;
const INLINE_PRICE = /[，,]\s*([¥￥]?\d{1,4}(?:\.\d{1,2})?\s*元)$/;
// 「商务印书馆2026年7月第一版」: the publisher and the date run together.
const PUBLISHED_AT = /(\D)(\d{4})\s*年\s*(\d{1,2})\s*月(?:第[^，,]{1,4}版)?/;
function readInline(book: ListedBook, rest: string): void {
  const price = INLINE_PRICE.exec(rest);
  if (price) book.price = price[1].replace(/\s+/g, '');
  readListMeta(book, (price ? rest.slice(0, price.index) : rest).replace(PUBLISHED_AT, '$1，$2年$3月'));
}
// A picture printed again and again in one post (a divider between its books) is no book's cover.
const DECOR_REPEATS = 3;
function withoutDecor(lines: string[]): string[] {
  const n = new Map<string, number>();
  for (const l of lines) if (IMG.test(l)) n.set(l, (n.get(l) ?? 0) + 1);
  return lines.filter((l) => (n.get(l) ?? 0) < DECOR_REPEATS);
}

function listedBooks(all: string[]): ListedBook[] {
  const lines = withoutDecor(all);
  const titled = lines.map((l, i) => {
    const inline = INLINE_TITLE.exec(l);
    if (inline && PUBLISHER.test(inline[2])) return { i, title: inline[1].trim(), skip: 0, inline: inline[2] };
    const t = LIST_TITLE.exec(l)?.[1] ?? bareTitleAt(lines, i);
    return t ? { i, title: t.trim(), skip: !LIST_TITLE.test(l) && /[：:]$/.test(l) ? 1 : 0, inline: '' } : null;
  }).filter((x): x is { i: number; title: string; skip: number; inline: string } => !!x);
  const at = titled.map((x) => x.i);
  const onSale = new Set<ListedBook>();
  const books = titled.map(({ i: t, title, skip, inline }, n) => {
    const book = blank(title);
    if (inline) readInline(book, inline);
    // The cover sits just above the title, perhaps above its number too; a one-line card's, just under it.
    const under = inline ? IMG.exec(lines[t + 1] ?? '') : null;
    book.cover = under ? under[1] : coverAbove(lines, t, n ? at[n - 1] + 1 : 0);
    const end = n + 1 < at.length ? at[n + 1] : lines.length;
    let j = t + 1 + skip;
    for (; j < Math.min(end, t + 1 + skip + META_LINES); j++) {
      const l = lines[j];
      // 豆瓣's weekly list: the title, its cover, then the labels.
      if (IMG.test(l) && j === t + 1 + skip && !book.cover) { book.cover = IMG.exec(l)![1]; continue; }
      // 「（以上作品排名不分先后）」「（点击即可购买）」: a note, not who wrote it; what follows may still be.
      // A link to buy it, right under the name, says it is a book on sale though nothing else is printed.
      if (/^[（(][^）)]*[）)]$/.test(l)) { if (j === t + 1 + skip && /购买|购书|下单/.test(l)) onSale.add(book); continue; }
      if (IMG.test(l) || LIST_NUMBER.test(l) || l.length > META_CHARS || /[。！？]$/.test(l)) break;
      readListMeta(book, l);
    }
    // One book-review account prints it after who and where, before the blurb; an image right above the next
    // title is that book's.
    const below = IMG.exec(lines[j] ?? '');
    if (!book.cover && below && j < end - 2) book.cover = below[1];
    book.blurb = lines.slice(j, end).filter((l) => !IMG.test(l) && !LIST_NUMBER.test(l)).map((l) => l.replace(BLURB_HEAD, ''))
      .filter((l) => l.length > META_CHARS / 2)
      .slice(0, BLURB_LINES).join('').slice(0, BLURB_CHARS);
    return book;
  }).filter((b) => b.authors || b.publisher || onSale.has(b));
  return books.length >= MIN_LISTED ? books : [];
}
