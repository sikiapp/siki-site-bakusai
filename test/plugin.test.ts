import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'

import { checkBoardMenu } from '@romtenma/siki-site-plugin-sdk'
import { createTestContext, readManifest, runCreateThread, runReply, runResolveUrl, runThread, runThreadList } from '@romtenma/siki-site-plugin-sdk/testing'
import plugin, { bodyHtml, boardPageUrl, DONE_URL, lastPage, MENU_URL, nextListPage, PAGE_SIZE, pageOf, pagePosts, parseAreaMenu, setPageGap, threadPageUrl, toSiteAnchors } from '../src/index'

// Pages are built here in the shape of bakusai.com's PC pages (December 2026) rather than
// copied, so the tests hold no one's posts.

setPageGap(0)

const { manifest } = readManifest(join(__dirname, '..'))
const domains = manifest?.domains ?? []
const O = 'https://bakusai.com'
const board = { type: 'board', host: 'bakusai.com', board: '104_523' } as const
const thread = { type: 'thread', host: 'bakusai.com', board: '104_523', threadkey: '13657414' } as const
const NOW = new Date(2026, 11, 12, 21, 0)

const tipso = (n: number) => `<span data-tipso='&lt;div class=&quot;resOverlayShow&quot;&gt;#${n} preview&lt;/div&gt;' class="resOverlay"><a href="/thr_res_show/acode=3/ctgid=104/bid=523/tid=13657414/rrid=${n}/" target="_blank" >&gt;&gt;${n}</a></span>`

const comment = (n: number, body = `comment ${n}`) => `
 <div class="article res_list_article " itemscope itemtype="http://schema.org/UserComments" id="res${n}"><hr><dt><div class="res_meta_wrap"><span class="resnumb"><a href="#pos_box" title="#${n}へ返信" onclick="x">#${n}</a></span>&ensp;<span itemprop="commentTime">2026/12/01 06:${String(n % 60).padStart(2, '0')}</span></div></dt><dd class="body "><div class="resbody" itemprop="commentText">${body}</div><br><div class="clear"></div></dd><div class="name_goodbad_box"><span class="name-wapper"><dd class="name">[匿名さん]</dd></span>
 <div class="rating_good_bad"><button class="good_Button"><span class="good_bad_loading"><img src="https://img2.bakusai.com/p/img/loading/ring.gif"></span></button></div>
</div></div>`

const form = (uq: string) => `<form action="/thr_cp/usp=a3c104b523t13657414uq${uq}/" method="post" enctype="multipart/form-data" name="directForm" id="ajax_directForm">
 <input type="hidden" name="admin_delete_btn" value="">
 <input type="hidden" name="bid" value="523">
 <input type="hidden" name="tid" value="13657414">
 <input type="hidden" name="ctgid" value="104">
 <input type="hidden" name="acode" value="3">
 <input type="hidden" name="tp" value="1">
 <input type="hidden" name="loaded_at" value="1797077454.0332">
 <textarea name="body" id="resizable"></textarea>
 <input type="text" id="name" name="name" value="">
</form>`

/** A thread page holding the given comment numbers, of a thread with `total` comments. */
function threadPage(nums: number[], total: number, opts: { top?: string, uq?: string } = {}) {
  return `<html><head><title>📺テスト &amp; スレ - TV実況中継掲示板｜${total}レス｜爆サイ.com東京版</title></head><body>
<div class="thrWholeLeft"><dl class="thr_top"><dt class="titleheader"><span class="posts" itemprop="datePublished">2026/12/01 06:06</span>
<div class="title_thr_wrap "><div id="title_thr" ><strong class="thr_status_icon" itemprop="headline" content="テスト &amp; スレ">テスト &amp; スレ</strong></div></div></dt></dl>
<dl id="thr_top">
 <dd class="body"><div id="threadImg"><a href="/thr_show/x/"><img src="https://img2.bakusai.com/p/img/dummyL.gif" data-original="https://img2.bakusai.com/m/imagebbs/_nosync/1/2/3/240.jpeg"></a></div><div id="threadBody" itemprop="articlebody">${opts.top ?? 'top line<br />\nsecond'}</div></dd><div class="author_shoppr_wrap"><dd class="name " itemprop="author">[<span>匿名さん</span>]&ensp;</dd><div class="res-count">${total}</div></div>
</dl>
<dl id="res_list" style="margin-top:5px;">${nums.map(n => comment(n)).join('')}
</dl>
<ul id="new_res" style="display:none;"><div class="article res_list_article" id="res0"><span itemprop="commentTime">0000/00/00 00:00</span><div class="resbody"></div></div></ul>
${form(opts.uq ?? '1')}
</div></body></html>`
}

const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)

test('package.json is a valid manifest that writes replies and threads', () => {
  assert.deepEqual(readManifest(join(__dirname, '..')).errors, [])
  assert.equal(manifest?.apiLevel, 2)
  assert.deepEqual(domains, ['bakusai.com'])
  assert.deepEqual(manifest?.post, { reply: true, createThread: true })
  assert.deepEqual(manifest?.thread, { partial: true }, 'long threads load as the reader scrolls')
  assert.equal(manifest?.login?.[0].url, 'https://bakusai.com/auth/login/')
})

test('boards, threads and posts resolve to the built-in keys, and URLs are rebuilt', async () => {
  const ctx = createTestContext()
  const resolve = async (url: string) => {
    const { ref, error } = await runResolveUrl(plugin, url, ctx, domains)
    assert.equal(error, undefined, url)
    return ref
  }
  assert.deepEqual(await resolve(`${O}/thr_tl/acode=3/ctgid=104/bid=523/`), board)
  assert.deepEqual(await resolve(`${O}/thr_tl/acode=13/ctrid=1/ctgid=104/bid=5841/p=2/`), { ...board, board: '104_5841' })
  assert.deepEqual(await resolve(`${O}/thr_res/acode=3/ctgid=104/bid=523/tid=13657414/tp=2/`), thread)
  assert.deepEqual(await resolve(`${O}/thr_res_show/acode=3/ctgid=104/bid=523/tid=13657414/rrid=866/`), { ...thread, res: 867 })
  assert.deepEqual(await resolve(`${O}/thr_res/acode=1/ctgid=104/bid=523/tid=13657414/rrid=0/p=1/tp=1/#res_pos`), { ...thread, res: 1 })
  assert.deepEqual(await resolve(`${O}/thr_res/acode=3/ctgid=104/bid=523/tid=13657414/#res12`), { ...thread, res: 13 })
  for (const url of [`${O}/areatop/acode=3/`, `${O}/thr_res/acode=3/ctgid=104/`, 'https://img2.bakusai.com/m/imagebbs/x.jpeg']) {
    assert.equal(await resolve(url), null, url)
  }
  assert.equal(plugin.buildUrl(board), `${O}/thr_tl/acode=1/ctgid=104/bid=523/`)
  assert.equal(plugin.buildUrl(thread), `${O}/thr_res/acode=1/ctgid=104/bid=523/tid=13657414`)
  assert.equal(plugin.buildUrl({ ...thread, res: 867 }), `${O}/thr_res_show/acode=1/ctgid=104/bid=523/tid=13657414/rrid=866/`)
  assert.equal(threadPageUrl(thread, 3), `${O}/thr_res/acode=1/ctgid=104/bid=523/tid=13657414/tp=1/ttgid=1/p=3/rw=1/`)
})

test('thread lists read both layouts a page at a time, counting the top post; 次のページ continues the list', async () => {
  const pictures = `<title>🚨事件・事故ニュース掲示板｜爆サイ.com東京版</title><div id="threadListField"><div class="thr_list" id="imgThreadList">
 <div class="img_thlist"><table><tr><th><div class="thr_title"><a href="/thr_res/acode=3/ctgid=104/bid=523/tid=101/tp=2/" title="記事 &amp; 一"><span>記事 &amp; 一</span></a></div></th></tr>
 <tr><td class="img_list"><img class="ofi" src="https://img2.bakusai.com/m/imagebbs/_nosync/9/9/1/240.jpeg"></td></tr>
 <tr><td> 5分前 <span class="chart_count_area"><span><span class="chart_balloon ballchaposi_img">閲覧数</span></span><span>6807</span></span>
 <span class="comment_count_area"><span class="thrimg_comment_space"><i></i><span class="comment_balloon ballcomposi_img">レス数</span></span><span>580</span></span></td></tr></table></div>
 <div class="img_thlist"><table><tr><th><a href="/thr_res/acode=3/ctgid=104/bid=523/tid=102/tp=2/" title="記事二"></a></th></tr><tr><td> 04/29 <span class="comment_count_area"><span><span class="comment_balloon">レス数</span></span><span>0</span></span></td></tr></table></div>
</div></div><div class="paging_nex_res_and_button"><a href="/thr_tl/acode=1/ctgid=104/bid=523/p=3/"><span class="paging_next_btn">次のページ</span><span class="paging_next_res">次の記事</span></a></div><div class="paging"><span class="paging_number">2</span><span class="paging_nextlink"><a href="/thr_tl/acode=1/ctgid=104/bid=523/p=3/"><img alt="次"></a></span></div>`
  const text = `<div id="thrListWrap"><div id="thrListInner" class="thrListType "><ul>
 <li data-tid="103"><span class="thrNumber">31</span><a href="/thr_res/acode=3/ctgid=104/bid=523/tid=103/tp=2/" class="thr_status_icon" title="【NHK】番組 421">【NHK】番組 421</a>
 <span class="thrListContent"><span class="thr-posted-ago">2時間前 </span><span class="chart_count_area"><span class="chart_balloon newslis_count">閲覧数</span><span>9806</span></span>
 <span class="comment_count_area newslis_count"><span class="thrlis_comment_space"><i></i><span class="comment_balloon newslis_count">レス数</span></span><span>965</span></span></span></li>
 <li data-tid="101"><a href="/thr_res/acode=3/ctgid=104/bid=523/tid=101/tp=2/" title="記事 &amp; 一">記事 &amp; 一</a><span>2026/11/28</span></li>
</ul></div></div><div class="paging"><span class="paging_number">3</span><span class="paging_nextlink"><a href="/thr_tl/acode=1/ctgid=104/bid=523/p=4/"><img alt="次"></a></span></div>`
  const ctx = createTestContext({ now: NOW, routes: { [boardPageUrl(board, 1)]: pictures, [boardPageUrl(board, 3)]: text } })
  const first = await runThreadList(plugin, board, ctx)
  assert.deepEqual(first.warnings, [])
  assert.deepEqual(ctx.requests.map(r => r.url), [boardPageUrl(board, 1)], 'an update reads the first page')
  assert.deepEqual(first.rows.map(r => [r.threadkey, r.title, r.resCount]), [['101', '記事 & 一', 581], ['102', '記事二', 1]])
  assert.equal(first.next, '3', 'the 次のページ link: the site numbers the first page 2')
  assert.equal(first.rows[0].updatedAt, NOW.getTime() - 5 * 60000)
  assert.equal(first.rows[0].thumbnail, 'https://img2.bakusai.com/m/imagebbs/_nosync/9/9/1/240.jpeg')
  assert.equal(first.rows[1].updatedAt, new Date(2026, 3, 29).getTime())

  const rest = await runThreadList(plugin, board, ctx, first.next)
  assert.deepEqual(rest.warnings, [])
  assert.equal(ctx.requests.at(-1)!.url, boardPageUrl(board, 3))
  assert.deepEqual(rest.rows.map(r => [r.threadkey, r.title, r.resCount]), [['103', '【NHK】番組 421', 966], ['101', '記事 & 一', 1]])
  assert.equal(rest.rows[0].updatedAt, NOW.getTime() - 2 * 3600000)
  assert.equal(rest.next, '4')

  // A link that does not go further ends the list, as does a page without one.
  assert.equal(nextListPage(pictures, 3), undefined)
  assert.equal(nextListPage('<div id="thrListInner"></div>', 1), undefined)
  await assert.rejects(plugin.getThreadList(board, ctx, { cursor: '1' }), /invalid list page/)
  const failing = createTestContext({ routes: { [boardPageUrl(board, 1)]: pictures } })
  await assert.rejects(plugin.getThreadList(board, failing, { cursor: '3' }), /HTTP 404/, 'a later page that fails is an error, not the end')

  const info = await plugin.getBoardInfo!(board, ctx)
  assert.deepEqual(info, { noname: '匿名さん', threadLimit: 1001, title: '🚨事件・事故ニュース' })

  const missing = createTestContext({ routes: { [boardPageUrl(board, 1)]: '<title>アクセスエラー｜爆サイ.com</title>[ERROR_CODE:THR_BBS:57]<br><h3 class="accessError_h3">掲示板データがありません、入力されたURLに誤りがあります。<br>お手数ですが</h3><h3 class="accessError_h3">前のページへは[戻るボタン]で戻って下さい。</h3>' } })
  await assert.rejects(plugin.getThreadList(board, missing), (e: any) => e.code === 'not_found' && /掲示板データがありません/.test(e.message))
})

test('a thread reads page by page; the top post is 1 and comment #n is n + 1', async () => {
  const total = PAGE_SIZE + 12
  const nums = range(1, total).filter(n => n !== 7)
  const routes = {
    [threadPageUrl(thread, 1)]: threadPage(nums.filter(n => n <= PAGE_SIZE), total, { top: `top line<br />\n<a href="https://news.example/a" target="_blank"><p class="newsUrl">元記事を読む</p></a><iframe src="https://www.youtube.com/embed/AbCdEf123"></iframe><div id="newsRecommendBbs"><a href="/thr_tl/x/">関連</a></div>` }),
    [threadPageUrl(thread, 2)]: threadPage(nums.filter(n => n > PAGE_SIZE), total, { uq: '2' }).replace('comment 51', `${tipso(50)}<br />\n${'&gt;&gt;0'} and <a href="https://example.com/x">https://example.com/x</a><img data-original="https://img2.bakusai.com/m/imagebbs/_nosync/4/5/6/240.jpeg">`),
  }
  // Opening reads the first page; the total makes Siki show the rest as not loaded.
  const ctx = createTestContext({ routes })
  const { page, warnings } = await runThread(plugin, thread, ctx)
  assert.deepEqual(warnings, [])
  assert.equal(page.title, 'テスト & スレ')
  assert.deepEqual(page.posts.map(p => p.num), range(1, PAGE_SIZE + 1))
  assert.equal(page.total, total + 1)
  const top = page.posts[0]
  assert.deepEqual([top.postId, top.name, top.postedAt], ['0', '匿名さん', new Date(2026, 11, 1, 6, 6).getTime()])
  assert.equal(top.body, 'top line<br>元記事を読む https://news.example/a<br>https://www.youtube.com/watch?v=AbCdEf123<br>https://img2.bakusai.com/m/imagebbs/_nosync/1/2/3/900.jpeg')
  assert.equal(page.posts[7].deleted, true, '#7 is gone')
  assert.deepEqual(ctx.requests.map(r => r.url), [threadPageUrl(thread, 1)])

  // Scrolling to post 55 reads the page that holds it.
  const known = page.posts.map(p => p.postId).concat(Array(total + 1 - page.posts.length).fill(undefined))
  const scrolled = createTestContext({ routes })
  const part = (await runThread(plugin, thread, scrolled, { knownCount: total + 1, knownPostIds: known, range: { from: 55, to: 60 }, loaded: [{ from: 1, to: 51 }] })).page
  assert.deepEqual(scrolled.requests.map(r => r.url), [threadPageUrl(thread, 2)])
  assert.deepEqual(part.posts.map(p => p.num), range(52, total + 1))
  assert.equal(part.total, total + 1)
  const c = part.posts[0]
  assert.deepEqual([c.num, c.postId, c.name, c.postedAt], [52, '51', '匿名さん', new Date(2026, 11, 1, 6, 51).getTime()])
  assert.equal(c.body, '&gt;&gt;51<br>&gt;&gt;1 and https://example.com/x<br>https://img2.bakusai.com/m/imagebbs/_nosync/4/5/6/900.jpeg')
  assert.equal((scrolled.storeData().forms as any)['104_523/13657414'].action, '/thr_cp/usp=a3c104b523t13657414uq2/', 'the form of the page read')

  // A log the built-in stored has no ids and anchors by the site's numbers: read it all.
  const builtin = createTestContext({ routes })
  const again = (await runThread(plugin, thread, builtin, { knownCount: 56, knownPostIds: Array(56).fill(undefined) })).page
  assert.equal(builtin.requests.length, 2)
  assert.deepEqual(again.posts.map(p => p.num), range(1, total + 1))
})

test('an update reads the page of the first post not stored and the last page; pages between wait for the reader', async () => {
  const total = PAGE_SIZE * 4 + 5
  const routes: Record<string, string> = {}
  for (let p = 1; p <= 5; p++) routes[threadPageUrl(thread, p)] = threadPage(range((p - 1) * PAGE_SIZE + 1, Math.min(p * PAGE_SIZE, total)), total, { uq: String(p) })
  const ctx = createTestContext({ routes })
  // Posts 1 to 60 stored when the thread had 60.
  const known = range(0, 59).map(String)
  const { page } = await runThread(plugin, thread, ctx, { knownCount: 60, knownPostIds: known })
  assert.deepEqual(ctx.requests.map(r => r.url), [threadPageUrl(thread, 2), threadPageUrl(thread, 5)])
  assert.deepEqual(page.posts.map(p => p.num), [...range(52, 101), ...range(202, total + 1)])
  assert.equal(page.total, total + 1)
  assert.equal((ctx.storeData().forms as any)['104_523/13657414'].action, '/thr_cp/usp=a3c104b523t13657414uq5/', 'the form of the last page')

  // On the last page already: one read.
  const one = createTestContext({ routes })
  await runThread(plugin, thread, one, { knownCount: 203, knownPostIds: range(0, 202).map(String) })
  assert.deepEqual(one.requests.map(r => r.url), [threadPageUrl(thread, 5)])
})

test('a missing thread is not found; a refused later page keeps what was read', async () => {
  const gone = createTestContext({ routes: { [threadPageUrl(thread, 1)]: '<title>アクセスエラー｜爆サイ.com</title>[ERROR_CODE:THR_THREAD:76]<h3 class="accessError_h3">スレッドデータがありません、入力されたURLに誤りがあります。<br></h3>' } })
  await assert.rejects(plugin.getThread(thread, { knownCount: 0, retry: false }, gone), (e: any) => e.code === 'not_found' && /スレッドデータがありません/.test(e.message))

  const limited = createTestContext({
    routes: {
      [threadPageUrl(thread, 1)]: threadPage(range(1, PAGE_SIZE), PAGE_SIZE + 3),
      [threadPageUrl(thread, 2)]: '<title>アクセスエラー｜爆サイ.com</title>[ERROR_CODE:thr_res:841]<h3 class="accessError_h3">前のページへは[戻るボタン]で戻って下さい。</h3>',
    },
  })
  const { page } = await runThread(plugin, thread, limited, { retry: true })
  assert.equal(page.posts.length, PAGE_SIZE + 1)
  assert.equal(page.total, PAGE_SIZE + 4, 'the rest shows as not loaded')
  assert.match(String(limited.logs.find(l => l.level === 'warn')?.args[0]), /爆サイのアクセスエラーです（thr_res:841）/)
  // A refused range read fails, so the reader can retry it.
  await assert.rejects(plugin.getThread(thread, { knownCount: PAGE_SIZE + 4, retry: false, knownPostIds: range(0, PAGE_SIZE).map(String), range: { from: 53, to: 54 } }, limited), /thr_res:841/)
  // Refused at the first page, the read fails with the code.
  const refused = createTestContext({ routes: { [threadPageUrl(thread, 1)]: '<title>アクセスエラー｜爆サイ.com</title>[ERROR_CODE:thr_res:841]' } })
  await assert.rejects(plugin.getThread(thread, { knownCount: 0, retry: false }, refused), (e: any) => e.code !== 'not_found' && /thr_res:841/.test(e.message))
})

test('pages hold the top post and fifty comments; a comment missing at the end of a full page was deleted', () => {
  assert.deepEqual([1, 2, 51, 52, 101, 102].map(pageOf), [1, 1, 1, 2, 2, 3])
  assert.equal(lastPage(0), 1)
  const page = (n: number, nums: number[]) => ({ page: n, data: { comments: nums.map(siteNum => ({ siteNum, post: { num: siteNum + 1, name: '', body: `c${siteNum}` } })), total: 0 } })
  const posts = pagePosts([page(2, [51, 52]), page(1, range(1, 48))], 2)
  assert.deepEqual(posts.map(p => p.num), range(2, 53), 'no top post on this first page')
  assert.deepEqual(posts.filter(p => p.deleted).map(p => p.num), [50, 51])
})

test('bodies keep text and the site\'s anchors map both ways', () => {
  assert.equal(bodyHtml('a &lt;b&gt;<br />\n<br />\n<br />\n' + tipso(3) + ' &amp; &gt;&gt;10-12'), 'a &lt;b&gt;<br><br>&gt;&gt;4 &amp; &gt;&gt;11-13')
  assert.equal(toSiteAnchors('>>1\n>>4-6 x'), '>>0\n>>3-5 x')
})

const answerPage = (inner: string) => `<html><head><title>爆サイ.com</title></head><body>${inner}</body></html>`
const confirmPage = (action: string, extra = '') => answerPage(`<form action="${action}" method="post"><input type="hidden" name="x" value="1"></form>${extra}`)

test('a reply goes through the site\'s first confirmation and lands on the thread', async () => {
  const action = `${O}/thr_cp/usp=a3c104b523t13657414uq1/`
  const routes = {
    [threadPageUrl(thread, 1)]: threadPage(range(1, 3), 3),
    [`POST ${action}`]: { text: confirmPage('/thr_rp/usp=abc123') },
    [`POST ${O}/thr_rp/usp=abc123`]: { url: `${O}/thr_res/acode=3/ctgid=104/bid=523/tid=13657414/`, text: threadPage(range(1, 4), 4) },
  }
  const ctx = createTestContext({ routes, domains })
  await runThread(plugin, thread, ctx)
  const { result, warnings } = await runReply(plugin, thread, ctx, { name: '名無し', mail: 'sage', message: '>>2 hello\n>>1' }, domains)
  assert.deepEqual([result, warnings], [{ status: 'posted' }, []])
  assert.deepEqual(ctx.sends.map(s => s.url), [action, `${O}/thr_rp/usp=abc123`])
  assert.deepEqual(ctx.sends[0].init.body, {
    stamp_data: '', image_post: '', admin_delete_btn: '', bid: '523', tid: '13657414', ctgid: '104', acode: '3', tp: '1', loaded_at: '1797077454.0332',
    body: '>>1 hello\n>>0', name: '名無し', mailaddr: 'sage',
  }, 'the form as the thread page gave it, with the page\'s own loaded_at')
  assert.deepEqual(ctx.sends[1].init.body, ctx.sends[0].init.body)
  assert.equal((ctx.storeData().forms as any)['104_523/13657414'], undefined, 'a used form is not reused')

  // Without a stored form the thread's first page gives it.
  const fresh = createTestContext({ routes, domains })
  assert.equal((await runReply(plugin, thread, fresh, { message: 'x' }, domains)).result.status, 'posted')
  assert.deepEqual(fresh.requests.map(r => r.url), [threadPageUrl(thread, 1)])
})

test('a second confirmation goes to the user; the answer posts to the action the site gave', async () => {
  const action = `${O}/thr_cp/usp=a3c104b523t13657414uq1/`
  const second = confirmPage('/thr_rp/usp=second1', '<div class="localrule_confirm">ローカルルール<br>を確認してください</div>')
  const routes = {
    [threadPageUrl(thread, 1)]: threadPage(range(1, 3), 3),
    [`POST ${action}`]: { text: confirmPage('/thr_rp/usp=first1') },
    [`POST ${O}/thr_rp/usp=first1`]: { text: second },
    [`POST ${O}/thr_rp/usp=second1`]: { text: answerPage('書き込みました') },
  }
  const ctx = createTestContext({ routes, domains })
  const first = await runReply(plugin, thread, ctx, { message: 'hi' }, domains)
  assert.deepEqual(first.result, { status: 'confirm', message: 'ローカルルール\nを確認してください' })
  const done = await runReply(plugin, thread, ctx, { message: 'hi', confirmed: true }, domains)
  assert.deepEqual(done.result, { status: 'posted' })
  assert.deepEqual(ctx.sends.map(s => s.url.slice(O.length)), ['/thr_cp/usp=a3c104b523t13657414uq1/', '/thr_rp/usp=first1', '/thr_rp/usp=second1'])
  assert.match(String(ctx.logs.find(l => l.level === 'info')?.args[0]), /post answer: HTTP 200/)
})

test('reCAPTCHA finishes in the browser; the site\'s refusals are errors', async () => {
  const action = `${O}/thr_cp/usp=a3c104b523t13657414uq1/`
  const captcha = confirmPage('/thr_rp/usp=cap1', '<script src="https://www.google.com/recaptcha/api.js" async defer></script>')
  const ctx = createTestContext({ routes: { [threadPageUrl(thread, 1)]: threadPage([1], 1), [`POST ${action}`]: { url: action, text: captcha } }, domains })
  const { result, warnings } = await runReply(plugin, thread, ctx, { message: 'hi' }, domains)
  assert.deepEqual(warnings, [])
  assert.equal(result.status, 'browser')
  assert.equal((result as any).url, action)
  assert.equal((result as any).done, DONE_URL)
  assert.equal((result as any).form.body, 'hi')

  for (const [page, message] of [
    ['<div class="formAlart">\n連続投稿はできません<br>', '連続投稿はできません'],
    ['<fieldset id="caution"><article>この掲示板は書込み禁止です<br>詳しくは</article></fieldset>', 'この掲示板は書込み禁止です'],
  ]) {
    const refused = createTestContext({ routes: { [threadPageUrl(thread, 1)]: threadPage([1], 1), [`POST ${action}`]: answerPage(page) }, domains })
    assert.deepEqual((await runReply(plugin, thread, refused, { message: 'hi' }, domains)).result, { status: 'error', message })
  }
})

test('a new thread posts the board\'s form; members-only boards ask to sign in', async () => {
  const formUrl = `${O}/thr_tc0/acode=1/ctgid=104/bid=523/`
  const threadForm = `<form action="/sch_result/" method="post"><input type="hidden" name="q" value=""></form>
<form action="/thr_tc1/usp=a1c104b523uq9/" method="post" name="thrAdd"><input type="hidden" name="ctgid" value="104"><input type="hidden" name="bid" value="523"><input type="hidden" name="newsbodycnt" value="2000"><input type="text" name="title" value=""></form>`
  const ctx = createTestContext({
    domains,
    routes: {
      [formUrl]: threadForm,
      [`POST ${O}/thr_tc1/usp=a1c104b523uq9/`]: { text: confirmPage('/thr_tc2/usp=t1') },
      [`POST ${O}/thr_tc2/usp=t1`]: { url: `${O}/thr_res/acode=1/ctgid=104/bid=523/tid=13999999/`, text: threadPage([], 0) },
    },
  })
  const { result } = await runCreateThread(plugin, board, ctx, { subject: '題名', message: '本文' }, domains)
  assert.deepEqual(result, { status: 'posted', thread: { type: 'thread', host: 'bakusai.com', board: '104_523', threadkey: '13999999' } })
  assert.deepEqual(ctx.sends[0].init.body, { trip_pass: '', recaptcha_response: '', ctgid: '104', bid: '523', newsbodycnt: '2000', title: '題名', body: '本文', name: '', mailaddr: '' })

  const members = createTestContext({ domains, routes: { [formUrl]: '<div>会員のみスレ作成が可能です。</div><p>このカテゴリーはログインユーザーのみ<br>スレッド作成可能となります。</p>' } })
  assert.deepEqual((await runCreateThread(plugin, board, members, { subject: 's' }, domains)).result, { status: 'login', message: 'このカテゴリーはログインユーザーのみスレッド作成可能となります。' })
})

test('page reads wait their turn, across calls', async () => {
  setPageGap(40)
  try {
    const ctx = createTestContext({ routes: { [boardPageUrl(board, 1)]: '<div id="thrListInner"></div>' } })
    const started = Date.now()
    await Promise.all([plugin.getBoardInfo!(board, ctx), plugin.getBoardInfo!(board, ctx), plugin.getBoardInfo!(board, ctx)])
    assert.ok(Date.now() - started >= 75, 'three reads take two gaps')
  } finally {
    setPageGap(0)
  }
})

test('getBoards reads Tokyo areamenu once, merges with bundled regional boards, and falls back on error', async () => {
  const sampleAreaMenu = `
<div class="ctg_box border_new"><div class="ctgTitle">ピックアップ</div><ul>
  <li><a href="/thr_tl/acode=3/ctgid=137/bid=1098/"><span class="ctg_menu_list_title">事件・事故ニュース</span></a></li>
</ul></div>
<div class="ctg_box border_whole"><div class="ctgTitle">ニュース掲示板</div><ul>
  <li><a href="/img_nl/acode=3/ctgid=137/"><span class="ctg_menu_list_title">ニュース速報</span></a></li>
  <li><a href="/thr_tl/acode=3/ctgid=137/bid=1098/"><span class="menu_emoji">🚨</span><span class="ctg_menu_list_title">事件・事故ニュース</span></a></li>
  <li><a href="/thr_tl/acode=3/ctgid=137/bid=999999/"><span class="ctg_menu_list_title">新設全国ニュース</span></a></li>
</ul></div>
<div class="ctg_box"><div class="ctgTitle">雑談掲示板</div><ul>
  <li><a href="/thr_tl/acode=3/ctgid=104/bid=523/"><span class="ctg_menu_list_title">TV実況中継</span></a></li>
  <li><a href="/thr_tl/acode=3/ctgid=104/bid=411/"><span class="ctg_menu_list_title">東京雑談総合</span></a></li>
  <li><a href="/thr_tl/acode=3/ctgid=104/bid=999998/"><span class="ctg_menu_list_title">新設東京ローカル板</span></a></li>
</ul></div>`

  const parsed = parseAreaMenu(sampleAreaMenu)
  assert.deepEqual(parsed.map(s => [s.category, s.whole, s.boards.length]), [
    ['ニュース', true, 2],
    ['雑談', false, 3],
  ])

  const liveCtx = createTestContext({ routes: { [MENU_URL]: sampleAreaMenu } })
  const liveMenu = await plugin.getBoards!(liveCtx)
  assert.deepEqual(liveCtx.requests.map(r => r.url), [MENU_URL], 'only one request per BBSMenu refresh')
  const checkedLive = checkBoardMenu(liveMenu)
  assert.deepEqual(checkedLive.warnings, [])

  const news = liveMenu.find(c => c.category === 'ニュース')
  assert.deepEqual(news?.boards, [
    { title: '事件・事故ニュース', url: `${O}/thr_tl/acode=1/ctgid=137/bid=1098/` },
    { title: '新設全国ニュース', url: `${O}/thr_tl/acode=1/ctgid=137/bid=999999/` },
  ])
  const zatsudan = liveMenu.find(c => c.category === '雑談')
  assert.deepEqual(zatsudan?.boards, [
    { title: 'TV実況中継', url: `${O}/thr_tl/acode=1/ctgid=104/bid=523/` },
  ])
  const tokyo = liveMenu.find(c => c.category === '東京')
  assert.deepEqual(tokyo?.boards, [
    { title: '東京雑談総合', url: `${O}/thr_tl/acode=1/ctgid=104/bid=411/` },
    { title: '新設東京ローカル板', url: `${O}/thr_tl/acode=1/ctgid=104/bid=999998/` },
  ])
  // Other bundled domestic areas are present alongside live Tokyo boards.
  assert.ok(liveMenu.some(c => c.category === '北海道' && c.boards.some(b => b.title === '札幌市雑談')))
  assert.ok(liveMenu.some(c => c.category === '大阪' && c.boards.length > 50))
  assert.ok(liveMenu.some(c => c.category === '沖縄' && c.boards.length > 30))

  // Access error or HTTP failure falls back cleanly to the bundled catalog.
  const errCtx = createTestContext({ routes: { [MENU_URL]: '<title>アクセスエラー｜爆サイ.com</title>[ERROR_CODE:thr_res:841]' } })
  const fallback = await plugin.getBoards!(errCtx)
  assert.ok(errCtx.logs.some(l => l.level === 'warn'))
  const checkedFallback = checkBoardMenu(fallback)
  assert.deepEqual(checkedFallback.warnings, [])
  assert.ok(fallback.length >= 40, 'national + 19 regional categories')

  // Every returned board URL is unique and resolves back to a valid board reference.
  const urls = new Set<string>()
  for (const cat of fallback) {
    for (const b of cat.boards) {
      assert.equal(urls.has(b.url), false, `duplicate board URL: ${b.url}`)
      urls.add(b.url)
      const { ref, error } = await runResolveUrl(plugin, b.url, errCtx, domains)
      assert.equal(error, undefined, b.url)
      assert.equal(ref?.type, 'board', b.url)
    }
  }
  assert.ok(urls.size > 3000, `expected >3000 boards, got ${urls.size}`)
})
