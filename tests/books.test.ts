import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIST_POST, extractBooks, dateOf } from '../server/content/books.ts';

const p = (...lines: string[]): string => lines.map((l) => `<p>${l}</p>`).join('');

test('a 联合书单 entry: title, cover, author, translator, publisher, ISBN, price, blurb', () => {
  const html = p('01', '<strong>《旧港事件：1860年大火与现代港城的形成》</strong>') +
    '<img alt="封面" src="https://x/img-proxy/?k=1">' +
    p('[美] 尤金·罗斯 著', '柳原 译', '远川馆 | 松溪人民出版社', 'ISBN：9787000000018', '定价：98.00元', '1860年，旧港发生大火。本书还原其经过。', '02');
  const [b] = extractBooks(html);
  assert.deepEqual(b, { title: '旧港事件：1860年大火与现代港城的形成', cover: 'https://x/img-proxy/?k=1',
    authors: '[美] 尤金·罗斯 著', translators: '柳原 译', publisher: '远川馆 | 松溪人民出版社', date: '', isbn: '9787000000018', subject: null,
    price: '98.00元', blurb: '1860年，旧港发生大火。本书还原其经过。02' });
});

test('lines run together: ISBN after the publisher, translator after the author, publisher after the translator', () => {
  const html = p('《世纪行旅》', '段远山 著周晚意译', '北城大学出版社ISBN：9787000000025', '简介。') +
    p('《骆驼与文明的缔造》', '[美]戴维·查尔斯 著', '扈青林译松溪出版集团', 'ISBN：9787000000032', '简介。');
  const [a, b] = extractBooks(html);
  assert.deepEqual([a.authors, a.translators, a.publisher, a.isbn], ['段远山 著', '周晚意译', '北城大学出版社', '9787000000025']);
  assert.deepEqual([b.translators, b.publisher], ['扈青林译', '松溪出版集团']);
});

test('译林 and 译文 are publishers, not a translator', () => {
  const html = p('《嘉礼旧事》', '任晚平 著', '石碑馆 | 译林出版社', 'ISBN：9787000000049') +
    p('《松溪神木记》', '龚静川 著', '上海译文出版社', 'ISBN：9787000000056');
  assert.deepEqual(extractBooks(html).map((b) => [b.translators, b.publisher]), [['', '石碑馆 | 译林出版社'], ['', '上海译文出版社']]);
});

test('a 豆瓣式 entry is read by its labels, a label alone on its line taking the next', () => {
  const html = p('书籍信息', '书名：旧名：相逢之书', '著者：（法）伊曼纽尔·勒韦尔', '译者：', '王晚舟、张书川', '出版社：北城师范大学出版社',
    'ISBN：978-7-000-00006-3', '页数：296', '【内容简介】《旧名》是朝向他者的书写。');
  const [b] = extractBooks(html);
  assert.deepEqual([b.title, b.authors, b.translators, b.publisher, b.isbn, b.blurb],
    ['旧名：相逢之书', '（法）伊曼纽尔·勒韦尔', '王晚舟、张书川', '北城师范大学出版社', '9787000000063', '《旧名》是朝向他者的书写。']);
});

test('no title line: the bare line above the labels, else a single-book post’s own title, else left out', () => {
  assert.equal(extractBooks(p('东方镜像', '作者:陈小川', 'ISBN: 9787000000070'))[0].title, '东方镜像');
  const headed = p('基本信息', '作者: 李晚霞', '出版社: 松溪人民出版社', 'ISBN: 9787000000087');
  assert.equal(extractBooks(headed, '新书速递｜《老屋与新家》')[0].title, '老屋与新家');
  assert.deepEqual(extractBooks(headed), []);
  assert.deepEqual(extractBooks(p('周远宁', '出版社: 旧港大学出版社', 'ISBN: 9787000000094')), []);
});

const img = (k: number): string => `<img src="https://x/${k}">`;

test('a numbered list without ISBNs: 《书名》 and one line of who, translator and publisher', () => {
  const html = [1, 2, 3].map((k) => img(k) + p(`0${k}《书${k}》`, `雅克·朗贝尔著，蓝川、李三远译，北城大学出版社，2019`)).join('') + p('结语。');
  const books = extractBooks(html, '一份当代艺术理论必读书单');
  assert.equal(books.length, 3);
  assert.deepEqual(extractBooks(html, '宋明川：当代科幻里的古典时刻'), [], 'an essay’s notes are not a list');
  assert.deepEqual([books[0].title, books[0].cover, books[0].authors, books[0].translators, books[0].publisher],
    ['书1', 'https://x/1', '雅克·朗贝尔著', '蓝川、李三远译', '北城大学出版社']);
});

test('a list without 《》: the short line under a cover, its title broken at the colon, then 「著」', () => {
  const html = img(1) + p('自由之为自由：', '启蒙政治的现代性筹划', '张远均 著', '松溪书局·Sylva', '2026年8月', '本书是对启蒙政治思想的一个体系性重述，以《法的精神》为主。') +
    img(2) + p('心术与治理', '洪川 著', '北城出版中心') + img(3) + p('哲学入门', '（德） 伊林·费舍尔 著', '黄远洲 译', '北城出版中心·象形');
  const books = extractBooks(html, '哲学新书联合书单（2026年第7期）');
  assert.deepEqual(books.map((b) => b.title), ['自由之为自由：启蒙政治的现代性筹划', '心术与治理', '哲学入门']);
  assert.deepEqual([books[0].authors, books[0].publisher], ['张远均 著', '松溪书局·Sylva']);
  assert.deepEqual([books[2].translators, books[2].publisher], ['黄远洲 译', '北城出版中心·象形']);
});

test('a post naming a book or two is not a list', () => {
  assert.deepEqual(extractBooks(p('《一本书》', '某某 著', '某出版社')), []);
  assert.deepEqual(extractBooks(p('《一本书》', '某某著，某出版社', '《另一本》', '某某著，某出版社'), '书单'), []);
});

test('dates printed every way read one way; what is not a date is left alone', () => {
  assert.deepEqual(['2026-4', '2025年2月', '2026.04', '2026/1/15', '2025年', '2026年1月出版', '2026'].map(dateOf),
    ['2026年4月', '2025年2月', '2026年4月', '2026年1月', '2025年', '2026年1月', '2026年']);
  assert.deepEqual(['2026-13', '1860年', '848', '精装 32开'].map(dateOf), [null, null, null, null]);
});

test("a book's date, labelled or on its own line in a list", () => {
  const [labelled] = extractBooks('<p>《北洲一万年》</p><p>作者: 埃文德</p><p>出版社: 松溪书店</p><p>出版年: 2026-4</p><p>ISBN: 9787000000100</p>');
  assert.equal(labelled.date, '2026年4月');
  const list = extractBooks(['无声的球场', '追逐风暴的人', '重塑旧梦'].map((t) => `<p>《${t}》</p><p>某某 著</p><p>旧港出版社</p><p>2026年1月</p>`).join(''), '好书榜｜十本书');
  assert.deepEqual(list.map((b) => [b.authors, b.publisher, b.date]), Array(3).fill(['某某 著', '旧港出版社', '2026年1月']));
});

test('a date after the publisher, a heading in the list and an English heading on the blurb are cleaned off', () => {
  const list = extractBooks(['甲书', '乙书', '丙书'].map((t) => `<p>《${t}》</p><p>某某 著</p><p>松溪出版集团 2026 年 9 月</p><p>推荐理由：</p><p>About the Book本书讲述了一个很长很长的故事，从古至今，横跨东西，值得一读再读，读完再读一遍，读到第三遍才算懂了。</p>`).join(''), '书单｜三本');
  assert.deepEqual(list.map((b) => [b.publisher, b.date, b.blurb.slice(0, 4)]), Array(3).fill(['松溪出版集团', '2026年9月', '本书讲述']));
});

test('a title printed 「作者 | 书名」 above 出版商 and an unlabelled date', () => {
  const [b] = extractBooks(`<p>Mark O'Dell | The Man Who Taught A Harbour Town To Read - Lin Zhou</p><img src="https://x/c.jpg"><p>作者：Mark O'Dell</p>
    <p>出版商：松溪書店（香港）有限公司,</p><p>2023年10月</p><p>ISBN：700000004X</p><p>Lin Zhou is the scholar who invented a new script.</p>`, '書訊｜十本書');
  assert.deepEqual([b.title, b.publisher, b.date, b.cover], ['The Man Who Taught A Harbour Town To Read - Lin Zhou', '松溪書店（香港）有限公司', '2023年10月', 'https://x/c.jpg']);
});

test('the author, binding and size between a subtitled title and its ISBN; date and publisher after it', () => {
  const [b] = extractBooks(`<p>心术与治理：古典思想发微（增订本）</p><p>洪川 著</p><p>精装 32开 496页</p><p>定价：98.80元</p><p>ISBN：978-7-000-00011-7</p>
    <p>2026年8月第1版第1次</p><p>北城出版集团 北城出版中心</p><p>推荐语｜</p><p>北城大学洪川教授力作。</p>`, '读者赠书｜洪川 新著');
  assert.deepEqual([b.title, b.authors, b.publisher, b.date, b.price], ['心术与治理：古典思想发微（增订本）', '洪川 著', '北城出版集团 北城出版中心', '2026年8月', '98.80元']);
});

test('「Contact us」 over 「主编」 is a masthead, not a book', () => {
  const books = extractBooks(['甲书', '乙书', '丙书'].map((t) => `<p>《${t}》</p><p>某某 著</p><p>旧港出版社</p>`).join('') +
    '<img src="https://x/m.jpg"><p>Contact us</p><p>主编</p><p>张迟</p>', '好书榜｜三本');
  assert.deepEqual(books.map((b) => b.title), ['甲书', '乙书', '丙书']);
});

test('one book a post recommends by name, with no ISBN, is read from the line its title names', () => {
  const html = ['<p>我们本期推荐的图书是由松溪外语出版社出版、杨川教授著：《知识旅行学》。</p>', '<p>【赠书规则】</p>',
    '<p><img src="https://img/cover.jpg"></p>', '<p>知识旅行学</p>', '<p>杨川 著</p>', '<p>出版社：松溪外语出版社 </p>',
    '<p>内容简介</p>', '<p>翻译远不止是两种语言之间的符号转换，更是人类知识跨越边界的旅行。本书系统阐释了翻译与知识的关系。</p>'].join('');
  const [b, more] = extractBooks(html, '好书推荐 | 杨川著《知识旅行学》【互动赠书】');
  assert.equal(more, undefined);
  assert.deepEqual([b.title, b.authors, b.publisher, b.cover], ['知识旅行学', '杨川 著', '松溪外语出版社', 'https://img/cover.jpg']);
  assert.match(b.blurb, /^翻译远不止/);
  assert.deepEqual(extractBooks(html, '杨川著《知识旅行学》读后'), []);       // not a book post by its title
});

test('a publisher\'s monthly list: 「01#《…》」 titles, one broken over two lines, the price on its own line', () => {
  const html = p('01#《在暮色中：一份时代诊断》', '[荷]扬·维尔德 著', '柯远 译', '松溪书店', '68.00元', 'ISBN：9787000000063', '本书源于一次演讲。') +
    p('02#《城邦为何兴盛：禀赋', '与兴衰》', '方远 著', '松溪书店', '138.00元', 'ISBN：9787000000070', '一部原创著作。');
  const [a, b] = extractBooks(html, '每月书单');
  assert.deepEqual([a.title, a.authors, a.translators, a.publisher, a.price], ['在暮色中：一份时代诊断', '[荷]扬·维尔德 著', '柯远 译', '松溪书店', '68.00元']);
  assert.deepEqual([b.title, b.price, b.blurb], ['城邦为何兴盛：禀赋与兴衰', '138.00元', '一部原创著作。']);
});

test('the same list\'s one-line rows: 「N.《书名》作者 出版社 定价 ISBN」', () => {
  const html = p('01#《在暮色中》', '扬·维尔德 著', '松溪书店', '68.00元', 'ISBN：9787000000063', '简介。', '本月新书',
    '1.《松溪研究（第十三辑）》松溪纪念馆 编松溪书店 75.00元 9787000000087',
    '2.《在暮色中》扬·维尔德 著 柯远 译 松溪书店 68.00元 9787000000063', '9.《海外文献编年》吴原 编著 松溪书店 98.00元 9787000000100',
    '26·《跨境之河》杨秋 著 松溪书店 68.00元 9787000000094');
  const books = extractBooks(html, '每月书单');
  assert.deepEqual(books.map((b) => b.title), ['在暮色中', '松溪研究（第十三辑）', '海外文献编年', '跨境之河']);
  const [, c, e, d] = books;
  assert.equal(e.authors, '吴原 编著');
  assert.deepEqual([c.authors, c.publisher, c.price, c.isbn], ['松溪纪念馆 编', '松溪书店', '75.00元', '9787000000087']);
  assert.deepEqual([d.authors, d.isbn], ['杨秋 著', '9787000000094']);
});

test('a weekly list whose covers sit between each title and its labels', () => {
  const html = ['01', '《林中之狼》', '[[img:https://x/1]]', '作者: 卡尔·维克', '出版社: 松溪书店', '出版年: 2026-10', '一部小说。',
    '02', '《小出游》', '[[img:https://x/2]]', '作者: 伊夫·沃', '出版社: 海峡出版社', '03', '《水泥地》', '[[img:https://x/3]]', '作者: 托马·伯恩', '出版社: 松溪人民出版社']
    .map((l) => (l.startsWith('[[img:') ? `<img src="${l.slice(6, -2)}">` : `<p>${l}</p>`)).join('');
  const books = extractBooks(html, '一周新书精选（10.22—10.28）');
  assert.deepEqual(books.map((b) => [b.title, b.authors, b.publisher, b.cover]), [
    ['林中之狼', '卡尔·维克', '松溪书店', 'https://x/1'], ['小出游', '伊夫·沃', '海峡出版社', 'https://x/2'], ['水泥地', '托马·伯恩', '松溪人民出版社', 'https://x/3']]);
});

test('a review titled 「某某评《书名》」 gives the book its card under the title', () => {
  const html = p('导语一句。', '《双影记》', '[俄]费·陀氏著', '李春译', '松溪译文出版社', '2026年3月出版', '256页，48.00元', '━━━━', '文︱孙某', '一段很长的书评正文，说的是这本小说怎样写一个人分裂成两个人的故事。');
  const [b] = extractBooks(html, '孙某评《双影记》丨如何与另外一个自己共处？');
  assert.deepEqual([b.title, b.authors, b.translators, b.publisher, b.date, b.price], ['双影记', '[俄]费·陀氏著', '李春译', '松溪译文出版社', '2026年3月', '48.00元']);
});

test('a review\'s card with its title bare and broken at the colon; a web novel\'s card is no book', () => {
  const html = p('导语。', '海湾五千年：', '全球史视野下的海湾', '[美]艾伦·弗洛著', '马百译', '松溪出版社', '2026年1月出版', '320页，79.00元', '━━━━', '文︱张某');
  assert.deepEqual(extractBooks(html, '张某评《海湾五千年》｜风从海上来').map((b) => [b.title, b.publisher, b.price]), [['海湾五千年：全球史视野下的海湾', '松溪出版社', '79.00元']]);
  const novel = p('《泼墨行》', '作者：张某西', '标签：民俗志异', '点评人：何某');
  assert.deepEqual(extractBooks(novel, '双年榜｜评《泼墨行》：小修士还能做大侠吗？'), []);
});

test('a book\'s preface posted on its own: the byline 「某某主编：《书名》」 and the publisher under it', () => {
  const html = p('导语一句。', '赵某 吴某主编：《精读范例：跨文化视野》', '松溪大学出版社，2026年', '传播学的未来', '本书是两季读书会讨论内容的精编，很长很长的一段序言正文从这里开始。');
  assert.deepEqual(extractBooks(html, '赵某 吴某｜旧事物正在消亡').map((b) => [b.title, b.authors, b.publisher, b.date]),
    [['精读范例：跨文化视野', '赵某 吴某主编', '松溪大学出版社', '2026年']]);
  // the same byline deep in an essay is a book it cites, not the post's
  const essay = p(...Array.from({ length: 12 }, (_, i) => `第${i}段正文，说了很多话。`), '某某著：《别的书》', '松溪出版社，2020年');
  assert.deepEqual(extractBooks(essay, '一篇随笔'), []);
});

test('「新书速递 | 《书名》」: the book its title names, with what a citation line in the post says of it', () => {
  const html = p('新书速递 | 《鼎革之风：巴黎，1748—1789》', '[1] 书籍信息', '[美]罗伯特·达某，《鼎革之风：巴黎，1748—1789》，张某 译，松溪大学出版社，2026年9月', '[2] 作者简介', '罗伯特·达某，当代新文化史巨擘。');
  assert.deepEqual(extractBooks(html, '新书速递 | 《鼎革之风》').map((b) => [b.title, b.authors, b.translators, b.publisher, b.date]),
    [['鼎革之风：巴黎，1748—1789', '[美]罗伯特·达某', '张某 译', '松溪大学出版社', '2026年9月']]);
  // only the name, where the post says nothing more of it
  assert.deepEqual(extractBooks(p('一段导语。'), '新书荐读｜《人性之镜：简明人类学》').map((b) => b.title), ['人性之镜：简明人类学']);
  // a talk about a new book is not one
  assert.deepEqual(extractBooks(p('一段导语。'), '《世界的一日》新书分享会'), []);
});

test('「每日一书 | 书名」: a labelled card with no title line takes the name after the column\'s bar', () => {
  const html = p('基本信息', '作者：【斯洛文尼亚】 某某·某某', '译者：林某', '出版社：松溪出版集团', '出版时间：2026.10', 'ISBN：9787521772395', '页数：328', '主要内容', '一段介绍。');
  assert.deepEqual(extractBooks(html, '每日一书 | 自由是一种没治的病').map((b) => [b.title, b.publisher, b.isbn]),
    [['自由是一种没治的病', '松溪出版集团', '9787521772395']]);
  // a bar in a title that is not a book column names nothing
  assert.deepEqual(extractBooks(html, '学术活动 | 自由是一种没治的病').map((b) => b.title), []);
});

test('the column\'s own name printed above the card is not the title: 「每日一书」 over 作者/出版社/ISBN', () => {
  // a publisher account, 2026-10-25: the bold 「每日一书」, the cover, then the labels with no 书名 line
  const html = p('<strong>每日一书</strong>', '<img src="https://x/img-proxy/?k=2">', '作者 ：孙某', '出版社 ：松溪出版社', '出版年： 2026-10',
    'ISBN ：9787010284194', '主要内容', '一段介绍。');
  assert.deepEqual(extractBooks(html, '每日一书｜中央红军长征初期电文研究').map((b) => [b.title, b.authors, b.isbn]),
    [['中央红军长征初期电文研究', '孙某', '9787010284194']]);
});

test('豆瓣\'s card copied with spaces for colons: 「出版年 2026-9」 above the ISBN is not the title', () => {
  const html = p('每日一书', '基本信息', '作者 林某', '出版社 松溪出版集团', '出版年 2026-9', 'ISBN 9787108084422', '页数 576页', '内容简介', '一段介绍。', '目录', '向下滑动查看更多', '第一章');
  const [book] = extractBooks(html, '每日一书｜“批评”的想象力：两个人与一个时代');
  assert.deepEqual([book.title, book.authors, book.publisher, book.date], ['“批评”的想象力：两个人与一个时代', '林某', '松溪出版集团', '2026年9月']);
  assert.equal(book.blurb, '一段介绍。');
  // a post's own byline 「作者 / 某某」 is not a label
  assert.equal(extractBooks(p('作者 / 牧某', '正文一段。'), '随笔').length, 0);
});

test('a book\'s card at the top of a post whose title does not say 新书', () => {
  const html = p('民族志拓边：现代大都市中的权力与抵抗', '[英]某某·某某等 著', '林某 译', '32开 520页', '2026.9', '松溪文景｜松溪出版集团', '109.90元',
    '编辑推荐', '✪一句', '内容简介', '这是一段足够长的内容简介，讲这本书写了什么、怎么写的，以及它为什么值得一读，再多写几个字凑够长度。', '作者简介', '某某，教授。这一段也写得足够长足够长足够长足够长足够长足够长。');
  const [book] = extractBooks(html, '著名社会学家领衔著作，讲述现代大都市中的权力与抵抗');
  assert.deepEqual([book.title, book.authors, book.translators, book.publisher, book.price, book.date],
    ['民族志拓边：现代大都市中的权力与抵抗', '[英]某某·某某等 著', '林某 译', '松溪文景｜松溪出版集团', '109.90元', '2026年9月']);
  assert.ok(book.blurb.startsWith('这是一段') && !book.blurb.includes('教授'));
  // a title line with no Chinese (the original's) is not taken
  assert.equal(extractBooks(p('Recherches d’anthropologie politique', '[法]某某 著', '松溪出版集团', '2026年10月'), '随笔').length, 0);
});

test('a 豆瓣 书评 names its book and subject at its head, in the feed\'s new and old ways', () => {
  const now = '<div><a href="https://www.douban.com/people/someone/">某人</a> 评论 <a href="https://book.douban.com/subject/38923473/">松溪的动物</a><p>读这本书的时候……</p></div>';
  assert.deepEqual(extractBooks(now, '人类还太年轻了 (评论: 松溪的动物)').map((b) => [b.title, b.subject]), [['松溪的动物', '38923473']]);
  const old = '<img src="https://img1.doubanio.com/view/subject/m/public/s1.jpg" /><a href="https://www.douban.com/people/x/">某人</a>评论: <a href="https://book.douban.com/subject/37536825//">松溪政治研究</a><br />评价: 推荐';
  assert.deepEqual(extractBooks(old, '书评丨某某 (评论: 松溪政治研究)').map((b) => [b.title, b.subject, b.cover]),
    [['松溪政治研究', '37536825', 'https://img1.doubanio.com/view/subject/m/public/s1.jpg']]);
  // a podcast's index linking a book is not a review
  assert.equal(extractBooks('<h2>相关索引</h2><ul><li><a href="https://book.douban.com/subject/36463571/">《巴别塔》</a></li></ul>', 'E22 走进《巴别塔》').length, 0);
});

test('a list printing each book on one line: 「《书名》（全3册），某某主编，某某出版社2026年7月第一版，268.00元」', () => {
  // 中华读书报月度好书榜 (2026-11-17): the line, the cover, the blurb, then one divider repeated between books
  const divider = '<img src="https://x/img-proxy/?k=div">';
  const book = (line: string, k: string): string[] => [line, `<img src="https://x/img-proxy/?k=${k}">`, '一段介绍，说这本书讲了什么，写得怎么样，值得一读的理由在哪里，作者此前又写过哪些书，这一本与它们有什么不同。', divider];
  const html = p('中华读书报月度好书榜始于2006年。', divider,
    '《中华读书报》2026年、2027年征订正在进行，恭请读者朋友到当地邮局订阅。',
    ...book('《图说中国古代物质文化常识》（全3册），姜某主编，松溪文献出版社2026年7月第一版，268.00元', 'a'),
    ...book('《幻觉之战：1911-1914年的德国政策》，[德]弗里茨·费某著，葛某译，商务印书馆2026年7月第一版，198.00元', 'b'),
    ...book('《四千里》，罗某著，北京十月文艺出版社、四川文艺出版社2026年10月第一版，68.00元', 'c'));
  const books = extractBooks(html, '2026年11月中华读书报月度好书榜（20种）');
  assert.deepEqual(books.map((b) => [b.title, b.authors, b.translators, b.publisher, b.date, b.price, b.cover]), [
    ['图说中国古代物质文化常识', '姜某主编', '', '松溪文献出版社', '2026年7月', '268.00元', 'https://x/img-proxy/?k=a'],
    ['幻觉之战：1911-1914年的德国政策', '[德]弗里茨·费某著', '葛某译', '商务印书馆', '2026年7月', '198.00元', 'https://x/img-proxy/?k=b'],
    ['四千里', '罗某著', '', '北京十月文艺出版社、四川文艺出版社', '2026年10月', '68.00元', 'https://x/img-proxy/?k=c'],
  ]);
  assert.match(books[0].blurb, /一段介绍/);
});

test('a one-line card read whole: 岳麓书社 is a publisher, 「某某文，某某图」 are both its makers', () => {
  const html = p(
    '《赴金山：19世纪淘金热中的华人移民与全球政治》，[美]艾某著，乌某、龚某译，岳麓书社2026年10月第一版，98.00元',
    '《我爱北京天安门》，朱某文，郁某图，贵州人民出版社2026年9月第一版，58.00元',
    '《沙海星途》，刘某著，浙江教育出版社2026年9月第一版，35.00元');
  assert.deepEqual(extractBooks(html, '2026年10月中华读书报月度好书榜（20种）').map((b) => [b.title, b.authors, b.publisher]), [
    ['赴金山：19世纪淘金热中的华人移民与全球政治', '[美]艾某著', '岳麓书社'],
    ['我爱北京天安门', '朱某文 郁某图', '贵州人民出版社'],
    ['沙海星途', '刘某著', '浙江教育出版社'],
  ]);
});

test('a note in brackets under the last book (「（以上作品排名不分先后）」) is not its author', () => {
  const html = p('《甲书》', '某甲 著', '松溪出版社', '《乙书》', '某乙 著', '松溪出版社', '《丁书》', '某丁 著', '松溪出版社', '《丙书》', '（以上作品排名不分先后）');
  assert.deepEqual(extractBooks(html, '9月文学报好书榜').map((b) => [b.title, b.authors]), [['甲书', '某甲 著'], ['乙书', '某乙 著'], ['丁书', '某丁 著']]);
});

test('a title that counts books or says 必读 is a list: 「15本文化人类学必读经典」', () => {
  for (const t of ['15本文化人类学必读经典', '人类学入门必读书目', '这10本书，读懂现代中国']) assert.ok(LIST_POST.test(t), t);
  for (const t of ['读了一年书的感受', '1本书也没读完的一年？', '东野圭吾走了，遗憾没能看到自己的第106本书上市']) assert.ok(!LIST_POST.test(t), t);
});

test('a labelled card with no ISBN (a publisher account 每日一书) is read: 书名 / 作者 / 译者 / 出版社 / 出版年', () => {
  const html = ['<p>每日一书</p>', '<p>基本信息</p>', '<p>书名：倩女：明末清初中国文学中的幽明与性别</p>', '<p>作者：[美]蔡九迪</p>',
    '<p>译者: 何博</p>', '<p>出版社: 江苏人民出版社</p>', '<p>出版年: 2026-9</p>', '<p>内容信息</p>', '<p>明清易代，社会动荡。</p>'].join('');
  const [b, ...rest] = extractBooks(html, '每日一书｜倩女：明末清初中国文学中的幽明与性别');
  assert.deepEqual(rest, []);
  assert.deepEqual([b.title, b.authors, b.translators, b.publisher, b.date], ['倩女：明末清初中国文学中的幽明与性别', '[美]蔡九迪', '何博', '江苏人民出版社', '2026年9月']);
  // a 书名 line with nothing labelled under it is a book cited, not a card
  assert.deepEqual(extractBooks('<p>书名：某书</p><p>这本书讲的是……</p>', '读书随笔'), []);
});

test('an unlabelled publisher among the labels is not the title; 中文书名 is the title over 英文书名', () => {
  const html = ['<p>每日一书</p>', '<p>01</p>', '<p>基本信息</p>', '<p>作者：邓招华</p>', '<p>人民出版社</p>', '<p>出版年：2026-8</p>', '<p>ISBN:9787010281612</p>'].join('');
  const [b] = extractBooks(html, '每日一书 | 整合与建构：20世纪40年代中国现代诗学整体研究');
  assert.deepEqual([b.title, b.authors, b.publisher], ['整合与建构：20世纪40年代中国现代诗学整体研究', '邓招华', '人民出版社']);
  const two = ['<p>书籍信息</p>', '<p>中文书名：思维的演化</p>', '<p>英文书名：A Natural History of Human Thinking</p>', '<p>[美]迈克尔·托马塞洛 著</p>',
    '<p>苏彦捷 等 译</p>', '<p>出版社：中国人民大学出版社</p>', '<p>ISBN：978-7-300-35451-4</p>'].join('');
  assert.equal(extractBooks(two, '相比人工智能，我们的智能从何而来?｜ 书籍推荐')[0].title, '思维的演化');
});

test('an animated GIF above a title is a WeChat divider, not the cover (2026-12-17, 《整合世界》)', () => {
  const gif = 'https://wechat2rss.example/img-proxy/?k=1&amp;u=https%3A%2F%2Fmmbiz.qpic.cn%2Fsz_mmbiz_gif%2Fabc%2F640%3Fwx_fmt%3Dgif';
  const html = `<p><img src="${gif}"></p><p>书名：整合世界：19世纪英国的全球治理</p><p>作者：阿兰·莱斯特</p>`
    + '<p>出版社：浙江大学出版社</p><p>ISBN：9787308277594</p>';
  const [b] = extractBooks(html, '史学书单｜11月新上市史学类好书汇总');
  assert.equal(b.title, '整合世界：19世纪英国的全球治理');
  assert.equal(b.cover, null);
});
