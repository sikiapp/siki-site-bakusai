// Siki site plugin for 爆サイ.com (bakusai.com).
//
//   https://bakusai.com/thr_tl/acode=<area>/ctgid=<c>/bid=<b>/[p=<n>/]          → board <c>_<b>
//   https://bakusai.com/thr_res/acode=<area>/ctgid=<c>/bid=<b>/tid=<t>/…        → thread <t>
//   https://bakusai.com/thr_res_show/…/tid=<t>/rrid=<n>/                         → post #<n>
//
// Board and thread keys are the built-in interpreter's, so logs it stored still open. The
// area (acode) only changes the page's heading, so URLs are built with acode=1 as the
// built-in did; the site moves the reader to their own area.
//
// A thread page (rw=1, oldest first) holds the thread's top post (the site's #0) and 50
// comments: page n has #50(n-1)+1 to #50n. Siki numbers posts from 1, so the top post is
// 1 and comment #n is post n + 1; anchors are rewritten both ways.
//
// Writing goes through the site's form as the built-in did. The site answers a post with
// a confirmation page, which is confirmed once as its button would; a second one is shown
// to the user. When the site asks for reCAPTCHA, the post is finished in Siki's browser.

import type {
  BoardInfo, BoardMenuCategory, BoardMenuEntry, BoardRef, FetchResult, Post, PostContext, PostDraft, PostResult, SiteContext, SitePlugin,
  SiteRef, ThreadDraft, ThreadFetchOptions, ThreadListOptions, ThreadListPage, ThreadPage, ThreadRef, ThreadRow,
} from '@romtenma/siki-site-plugin-sdk'
import { LOCAL_AREA_BOARDS, NATIONAL_BOARD_SNAPSHOT } from './boardsCatalog'

export const HOST = 'bakusai.com'
const ORIGIN = `https://${HOST}`
/** Area menu read once per BBSMenu refresh to update national shared boards and Tokyo local boards. */
export const MENU_URL = `${ORIGIN}/areamenu/acode=3/`
/** Comments on a thread page. */
export const PAGE_SIZE = 50
/** The built-in's readonly_num: the top post and 1000 comments. */
const THREAD_LIMIT = 1001
/** Pages read in one update: a thread at THREAD_LIMIT, and some slack. */
const MAX_PAGES = Math.ceil(THREAD_LIMIT / PAGE_SIZE) + 2
/**
 * Milliseconds between page requests, for all of the plugin's reads together. The site
 * refuses pages read about a second apart (thr_res:860), then every page for a few
 * minutes (thr_res:841); pages 2.5 seconds apart were read (December 2026). The built-in
 * interpreter read one page at a time, as the reader scrolled.
 */
let pageGap = 2500
/** For tests. */
export function setPageGap(ms: number) { pageGap = ms }
let nextAt = 0
/** ctx.fetch, waiting for its turn. */
async function fetchPage(ctx: SiteContext, url: string): Promise<FetchResult> {
  const now = Date.now()
  const at = Math.max(now, nextAt)
  nextAt = at + pageGap
  if (at > now) await new Promise(resolve => setTimeout(resolve, at - now))
  return ctx.fetch(url)
}
const NONAME = '匿名さん'
/** Where the browser lands after a post that needed reCAPTCHA. */
export const DONE_URL = `${ORIGIN}/thr_res/`
/** A form read from a thread page is used for a post within this time. */
const FORM_TTL = 6 * 3600 * 1000
/** A confirmation is answered within this time (Siki's own limit is 10 minutes). */
const CONFIRM_TTL = 10 * 60 * 1000
/** Thread forms kept in the store. */
const FORMS_KEPT = 30

const BOARD_RE = /^(\d{1,6})_(\d{1,8})$/
const KEY_RE = /^\d{1,12}$/

const boardParts = (board: string) => {
  const m = board.match(BOARD_RE)
  return m ? { ctgid: m[1], bid: m[2] } : undefined
}
const threadOk = (ref: ThreadRef) => ref.host === HOST && !!boardParts(ref.board) && KEY_RE.test(ref.threadkey)

export function boardPageUrl(ref: BoardRef, page: number): string {
  const { ctgid, bid } = boardParts(ref.board)!
  return `${ORIGIN}/thr_tl/acode=1/ctgid=${ctgid}/bid=${bid}/${page > 1 ? `p=${page}/` : ''}`
}

export function threadPageUrl(ref: ThreadRef, page: number): string {
  const { ctgid, bid } = boardParts(ref.board)!
  return `${ORIGIN}/thr_res/acode=1/ctgid=${ctgid}/bid=${bid}/tid=${ref.threadkey}/tp=1/ttgid=1/${page > 1 ? `p=${page}/` : ''}rw=1/`
}

const decodeEntities = (s: string) => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&nbsp;|&ensp;|&emsp;|&thinsp;/g, ' ')
  .replace(/&amp;/g, '&')

/** Plain text of an HTML fragment, on one line. */
export const plainText = (html: string) => decodeEntities(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim()

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The full-size picture of an imagebbs thumbnail (…/240.jpeg → …/900.jpeg), as the built-in showed. */
const fullPicture = (url: string) => url.replace(/(\/m\/imagebbs\/.*?)\/\d+\.jpeg/, '$1/900.jpeg')

/** A YouTube player's page, for an embedded player. */
const videoPage = (src: string) => {
  const id = src.match(/^https:\/\/www\.youtube(?:-nocookie)?\.com\/embed\/([\w-]{6,})/)?.[1]
  return id ? `https://www.youtube.com/watch?v=${id}` : src
}

const onSite = (href: string) => /^\//.test(href) || /^https?:\/\/(?:[\w-]+\.)*bakusai\.com(?:[/?#]|$)/.test(href)

/**
 * A post body as Siki's HTML: line breaks become <br>, links to other sites become their
 * URL after the text, the site's own links become their text (Siki links >>n itself),
 * and other text stays escaped. anchor maps the site's number in >>n to Siki's.
 */
export function bodyHtml(html: string, anchor: (siteNum: number) => number = n => n + 1, extraLines: string[] = []): string {
  const text = html
    // Line breaks are <br>; the newlines after them are only the page's layout.
    .replace(/\s*[\r\n]+\s*/g, ' ')
    // An anchor carries a preview of the post it points at.
    .replace(/\sdata-tipso='[^']*'/g, '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<iframe\b[^>]*\ssrc="(https?:\/\/[^"]+)"[^>]*>(?:\s*<\/iframe>)?/gi, (_, src) => `<br>${videoPage(decodeEntities(src))}<br>`)
    .replace(/<a\b[^>]*\shref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href, inner) => {
      const url = decodeEntities(href)
      const label = plainText(inner)
      if (onSite(url) || !/^https?:\/\//.test(url)) return inner
      return label && label !== url ? `${label} ${url}` : url
    })
    .replace(/<br\s*\/?>|<\/(?:div|p|li|ul|h\d|dd|dt|tr|table)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
  const lines = decodeEntities(text).split('\n').map(line => line.replace(/[\t\r ]+/g, ' ').trim())
  const kept: string[] = []
  for (const line of lines) {
    // At most one blank line in a row.
    if (!line && (!kept.length || !kept[kept.length - 1])) continue
    kept.push(line)
  }
  while (kept.length && !kept[kept.length - 1]) kept.pop()
  const body = kept.map(escapeHtml).join('<br>')
    .replace(/&gt;&gt;(\d{1,4})(?:-(\d{1,4}))?/g, (_, a, b) => `&gt;&gt;${anchor(Number(a))}${b !== undefined ? `-${anchor(Number(b))}` : ''}`)
  return [body, ...extraLines.map(escapeHtml)].filter(Boolean).join('<br>')
}

/** The message with Siki's >>n turned into the site's numbers (post n is the site's #n-1). */
export function toSiteAnchors(message: string): string {
  const site = (n: string) => String(Math.max(0, Number(n) - 1))
  return message.replace(/>>(\d{1,4})(?:-(\d{1,4}))?/g, (_, a, b) => `>>${site(a)}${b !== undefined ? `-${site(b)}` : ''}`)
}

/** The site's error page (「アクセスエラー」): its message, and whether it says the page does not exist. */
export function accessError(html: string): { message: string, missing: boolean } | undefined {
  if (!/<title>\s*アクセスエラー/.test(html)) return
  const code = html.match(/\[ERROR_CODE:([\w:]+)\]/)?.[1] ?? ''
  // Every error page ends with a note about the back button; the first other note says what happened.
  const notes = [...html.matchAll(/<h3 class="accessError_h3">([\s\S]*?)(?:<br|<\/h3>)/g)]
    .map(m => plainText(m[1])).filter(t => t && !t.startsWith('前のページへは'))
  return { message: notes[0] ?? `爆サイのアクセスエラーです${code ? `（${code}）` : ''}。しばらく待ってから読み直してください`, missing: /^THR_(?:THREAD|BBS)\b/.test(code) }
}

const plugin: SitePlugin = {
  resolveUrl(url: URL): SiteRef | null {
    if (url.hostname !== HOST && url.hostname !== `www.${HOST}`) return null
    const m = url.pathname.match(/^\/(thr_tl|thr_res|thr_res_show|thr_tc0)\/(.*)$/)
    if (!m) return null
    const params: Record<string, string> = {}
    for (const part of m[2].split('/')) {
      const p = part.match(/^(\w+)=(\d+)$/)
      if (p) params[p[1]] = p[2]
    }
    if (!params.ctgid || !params.bid) return null
    const board = `${params.ctgid}_${params.bid}`
    if (!BOARD_RE.test(board)) return null
    if (m[1] === 'thr_tl' || m[1] === 'thr_tc0') return { type: 'board', host: HOST, board }
    if (!params.tid || !KEY_RE.test(params.tid)) return null
    const ref: ThreadRef = { type: 'thread', host: HOST, board, threadkey: params.tid }
    const res = params.rrid ?? url.hash.match(/^#(?:res)?(\d{1,4})$/)?.[1]
    if (res !== undefined) ref.res = Number(res) + 1
    return ref
  },

  buildUrl(ref: SiteRef): string {
    if (ref.type === 'board') return boardPageUrl(ref, 1)
    const { ctgid, bid } = boardParts(ref.board) ?? { ctgid: '0', bid: '0' }
    // The built-in interpreter's forms, so stored and synced URLs keep their shape.
    const base = `acode=1/ctgid=${ctgid}/bid=${bid}/tid=${ref.threadkey}`
    if (ref.res && ref.res > 1) return `${ORIGIN}/thr_res_show/${base}/rrid=${ref.res - 1}/`
    return `${ORIGIN}/thr_res/${base}`
  },

  async getBoards(ctx: SiteContext): Promise<BoardMenuCategory[]> {
    try {
      const res = await fetchPage(ctx, MENU_URL)
      if (res.status === 200 && !accessError(res.text)) {
        const live = parseAreaMenu(res.text)
        if (live.length) return buildBoardMenu(live)
      }
      ctx.log.warn(`areamenu fetch unavailable (HTTP ${res.status}); using bundled board catalog`)
    } catch (e) {
      ctx.log.warn(`areamenu fetch failed; using bundled board catalog: ${e instanceof Error ? e.message : e}`)
    }
    return buildBoardMenu()
  },

  async getBoardInfo(ref: BoardRef, ctx: SiteContext): Promise<BoardInfo> {
    const info: BoardInfo = { noname: NONAME, threadLimit: THREAD_LIMIT }
    if (!boardParts(ref.board)) return info
    const res = await fetchPage(ctx, boardPageUrl(ref, 1))
    if (res.status === 200) {
      const title = boardTitle(res.text)
      if (title) info.title = title
    }
    return info
  },

  // An update reads the first page of the list; the reader reads the next pages with
  // 「続きを読む」, following the page's 次のページ link (nextListPage).
  async getThreadList(ref: BoardRef, ctx: SiteContext, opts: ThreadListOptions = {}): Promise<ThreadListPage> {
    if (ref.host !== HOST || !boardParts(ref.board)) throw ctx.errors.notFound(`no board ${ref.board}`)
    let page = 1
    if (opts.cursor !== undefined) {
      page = Number(opts.cursor)
      if (!Number.isSafeInteger(page) || page < 2) throw new Error(`invalid list page ${opts.cursor}`)
    }
    const res = await fetchPage(ctx, boardPageUrl(ref, page))
    if (res.status !== 200) throw res.status === 404 && page === 1 ? ctx.errors.notFound() : new Error(`HTTP ${res.status}`)
    const error = accessError(res.text)
    if (error) throw error.missing && page === 1 ? ctx.errors.notFound(error.message) : new Error(error.message)
    const seen = new Set<string>()
    const threads = parseThreadList(res.text, ctx).filter(row => !seen.has(row.threadkey) && !!seen.add(row.threadkey))
    const next = nextListPage(res.text, page)
    return next === undefined ? { threads } : { threads, next: String(next) }
  },

  async getThread(ref: ThreadRef, opts: ThreadFetchOptions, ctx: SiteContext): Promise<ThreadPage> {
    if (!threadOk(ref)) throw ctx.errors.notFound()
    // A stored post's id is the site's number, one less than its position. Logs the
    // built-in interpreter stored have no ids and anchors by the site's numbers: read
    // the whole thread so the stored posts are replaced, anchors included.
    const ids = opts.knownPostIds ?? []
    const idsMatch = ids.some(id => id !== undefined) && ids.every((id, i) => id === undefined || id === String(i))
    const knownCount = idsMatch ? opts.knownCount : 0

    const read = async (page: number) => {
      const res = await fetchPage(ctx, threadPageUrl(ref, page))
      if (res.status === 404) throw ctx.errors.notFound()
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
      const error = accessError(res.text)
      if (error) throw error.missing ? ctx.errors.notFound(error.message) : new Error(error.message)
      return { page, data: parseThreadPage(res.text) }
    }
    const result = (pages: ReadPage[]): ThreadPage => {
      const { data } = pages[0]
      const total = Math.max(...pages.map(p => p.data.total)) + 1
      const posts = pagePosts(pages, lastPage(total))
      if (!posts.length && knownCount === 0) throw ctx.errors.notFound('no posts')
      return { ...(data.title ? { title: data.title } : {}), posts, total }
    }

    // The reader scrolled to posts not loaded (siki.thread.partial): the page of the first.
    if (opts.range && idsMatch) {
      const page = await read(pageOf(opts.range.from))
      await saveForm(ctx, ref, page.data.form)
      return result([page])
    }

    // The whole thread: a retry, or a log stored without the plugin's numbers.
    if (opts.retry || (opts.knownCount > 0 && !idsMatch)) {
      const first = await read(1)
      const pages = [first]
      const last = Math.min(lastPage(first.data.total + 1), MAX_PAGES)
      for (let next = 2; next <= last; next++) {
        try {
          pages.push(await read(next))
        } catch (e) {
          // Keep what was read; the rest shows as not loaded and loads as the reader scrolls.
          ctx.log.warn(`page ${next} of ${ref.threadkey}: ${e instanceof Error ? e.message : e}`)
          break
        }
      }
      await saveForm(ctx, ref, pages[pages.length - 1].data.form)
      return result(pages)
    }

    // Opening reads the first page; an update reads the page of the first post not stored
    // and the last page. Pages between show as not loaded until the reader scrolls to them.
    const first = await read(knownCount > 0 ? pageOf(knownCount + 1) : 1)
    const pages = [first]
    const last = lastPage(first.data.total + 1)
    if (knownCount > 0 && last > first.page) {
      try {
        pages.push(await read(last))
      } catch (e) {
        ctx.log.warn(`page ${last} of ${ref.threadkey}: ${e instanceof Error ? e.message : e}`)
      }
    }
    await saveForm(ctx, ref, pages[pages.length - 1].data.form)
    return result(pages)
  },

  post: {
    async reply(ref: ThreadRef, draft: PostDraft, ctx: PostContext): Promise<PostResult> {
      if (!threadOk(ref)) return { status: 'error', message: 'スレッドの URL が正しくありません' }
      let form = await storedForm(ctx, ref)
      if (!form) {
        const res = await fetchPage(ctx, threadPageUrl(ref, 1))
        const error = accessError(res.text)
        if (error) return { status: 'error', message: error.message }
        form = parseForm(res.text, /\/thr_cp\//)
        if (!form) return { status: 'error', message: 'このスレッドの書き込み欄が見つかりませんでした' }
      }
      const fields: Record<string, string> = {
        stamp_data: '', image_post: '', ...form.fields,
        body: toSiteAnchors(draft.message), name: draft.name, mailaddr: draft.mail,
      }
      const result = await submit(ctx, `reply:${ref.board}/${ref.threadkey}`, form.action, fields, draft.confirmed, threadPageUrl(ref, 1))
      if (result.status === 'posted') {
        await dropForm(ctx, ref)
        return { status: 'posted' }
      }
      return result
    },

    async createThread(ref: BoardRef, draft: ThreadDraft, ctx: PostContext): Promise<PostResult> {
      const parts = ref.host === HOST ? boardParts(ref.board) : undefined
      if (!parts) return { status: 'error', message: '掲示板の URL が正しくありません' }
      const formUrl = `${ORIGIN}/thr_tc0/acode=1/ctgid=${parts.ctgid}/bid=${parts.bid}/`
      const page = await fetchPage(ctx, formUrl)
      const error = accessError(page.text)
      if (error) return { status: 'error', message: error.message }
      const form = parseForm(page.text, /\/thr_tc1\//)
      if (!form) {
        // Some boards let only members start threads.
        const members = plainText(page.text.match(/このカテゴリーは[\s\S]{0,120}?可能となります。/)?.[0] ?? '')
        if (members) return { status: 'login', message: members }
        return { status: 'error', message: 'この掲示板のスレッド作成の欄が見つかりませんでした' }
      }
      const fields: Record<string, string> = {
        trip_pass: '', recaptcha_response: '', ...form.fields,
        title: draft.subject, body: draft.message, name: draft.name, mailaddr: draft.mail,
      }
      const result = await submit(ctx, `thread:${ref.board}`, form.action, fields, draft.confirmed, formUrl)
      if (result.status === 'posted' && result.landed) {
        const landed = plugin.resolveUrl(new URL(result.landed), ctx) as SiteRef | null
        if (landed?.type === 'thread' && landed.board === ref.board) {
          return { status: 'posted', thread: { type: 'thread', host: HOST, board: landed.board, threadkey: landed.threadkey } }
        }
      }
      return result.status === 'posted' ? { status: 'posted' } : result
    },
  },
}

export default plugin

type Submitted = Exclude<PostResult, { status: 'posted' }> | { status: 'posted', landed?: string }

/**
 * Posts fields to the form's action and reads the answer. The site's first confirmation
 * page is confirmed as its button would; a second goes to the user, and the answer to
 * that is posted to the action the site gave.
 */
async function submit(ctx: PostContext, key: string, action: string, fields: Record<string, string>, confirmed: boolean, referer: string): Promise<Submitted> {
  const pendingKey = `pending:${key}`
  if (confirmed) {
    const pending = await ctx.store.get<{ action: string, at: number }>(pendingKey)
    if (pending && Date.now() - pending.at < CONFIRM_TTL) action = pending.action
  }
  await ctx.store.delete(pendingKey)
  const send = (path: string, ref: string) => ctx.send(`${ORIGIN}${path}`, {
    method: 'POST', headers: { referer: ref, origin: ORIGIN }, body: fields,
  })
  let res = await send(action, referer)
  let answer = readAnswer(res)
  if (answer.kind === 'confirm' && !confirmed) {
    res = await send(answer.action, res.url)
    answer = readAnswer(res)
  }
  switch (answer.kind) {
    case 'error': return { status: 'error', message: answer.message }
    case 'browser': return { status: 'browser', url: res.url, form: fields, done: DONE_URL }
    case 'confirm':
      await ctx.store.set(pendingKey, { action: answer.action, at: Date.now() })
      return { status: 'confirm', message: answer.message }
    case 'posted':
      if (!answer.landed) ctx.log.info(`post answer: HTTP ${res.status} at ${res.url}: ${plainText(res.text.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '').slice(0, 100)}`)
      return { status: 'posted', ...(answer.landed ? { landed: answer.landed } : {}) }
  }
}

export type Answer =
  | { kind: 'posted', landed?: string }
  | { kind: 'error', message: string }
  | { kind: 'confirm', action: string, message: string }
  | { kind: 'browser' }

/** What the site's answer to a post means, read as the built-in interpreter did. */
export function readAnswer(res: FetchResult): Answer {
  const html = res.text
  if (res.status >= 400) return { kind: 'error', message: `書き込めませんでした（HTTP ${res.status}）` }
  const alert = html.match(/<div class="formAlart">\s*([\s\S]*?)<br/)?.[1]
  if (alert !== undefined) return { kind: 'error', message: plainText(alert) || '書き込めませんでした' }
  const caution = html.match(/<fieldset id="caution">[\s\S]*?<article>([\s\S]*?)<\/article>/)?.[1]
  if (caution !== undefined) return { kind: 'error', message: plainText(caution.split(/<br\s*\/?>/)[0]) || '書き込めませんでした' }
  const error = accessError(html)
  if (error) return { kind: 'error', message: error.message }
  let landed: URL | undefined
  try { landed = new URL(res.url) } catch {}
  if (landed?.hostname === HOST && landed.pathname.startsWith('/thr_res/')) return { kind: 'posted', landed: landed.href }
  // A page with a form to post again: the site wants the post confirmed.
  const action = html.match(/action="(\/\w+\/usp=\w+)"/)?.[1]
  if (action) {
    if (/src="https:\/\/www\.google\.com\/recaptcha\/api\.js/.test(html)) return { kind: 'browser' }
    const rule = html.match(/<div class="localrule_confirm">([\s\S]*?)<\/div>/)?.[1]
    return { kind: 'confirm', action, message: bodyText(rule ?? '') || '書き込みの確認を求められました' }
  }
  return { kind: 'posted' }
}

/** Multi-line plain text of an HTML fragment. */
const bodyText = (html: string) => decodeEntities(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ''))
  .split('\n').map(l => l.trim()).filter(Boolean).join('\n')

export type SiteForm = { action: string, fields: Record<string, string> }

/** The form whose action matches, with its hidden fields. */
export function parseForm(html: string, action: RegExp): SiteForm | undefined {
  for (const m of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/g)) {
    const path = m[1].match(/\saction="(\/[^"]*)"/)?.[1]
    if (!path || !action.test(path)) continue
    const fields: Record<string, string> = {}
    for (const input of m[2].matchAll(/<input\b([^>]*)>/g)) {
      const attr = (name: string) => input[1].match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]
      if (attr('type') !== 'hidden') continue
      const name = attr('name')
      if (name) fields[name] = decodeEntities(attr('value') ?? '')
    }
    return { action: decodeEntities(path), fields }
  }
}

type StoredForms = Record<string, SiteForm & { at: number }>
const formKey = (ref: ThreadRef) => `${ref.board}/${ref.threadkey}`

/**
 * Keeps the thread's form as it was when Siki last read the thread, so a reply carries
 * the time the page was loaded (loaded_at), as the site's own form does.
 */
async function saveForm(ctx: SiteContext, ref: ThreadRef, form: SiteForm | undefined) {
  if (!form) return
  const forms = (await ctx.store.get<StoredForms>('forms')) ?? {}
  forms[formKey(ref)] = { ...form, at: Date.now() }
  const keys = Object.keys(forms).sort((a, b) => forms[b].at - forms[a].at)
  for (const old of keys.slice(FORMS_KEPT)) delete forms[old]
  await ctx.store.set('forms', forms)
}

async function storedForm(ctx: SiteContext, ref: ThreadRef): Promise<SiteForm | undefined> {
  const form = (await ctx.store.get<StoredForms>('forms'))?.[formKey(ref)]
  return form && Date.now() - form.at < FORM_TTL ? { action: form.action, fields: form.fields } : undefined
}

async function dropForm(ctx: SiteContext, ref: ThreadRef) {
  const forms = await ctx.store.get<StoredForms>('forms')
  if (!forms?.[formKey(ref)]) return
  delete forms[formKey(ref)]
  await ctx.store.set('forms', forms)
}

export type AreaMenuBoard = { board: string, title: string }
export type AreaMenuSection = { category: string, whole: boolean, boards: AreaMenuBoard[] }

const SKIP_MENU_CATEGORIES = new Set(['全部から検索', '最新', 'ピックアップ'])

/** Parses /areamenu/acode=<n>/ into category sections with board keys and clean titles. */
export function parseAreaMenu(html: string): AreaMenuSection[] {
  const sections: AreaMenuSection[] = []
  for (const box of html.split(/(?=<div class="ctg_box\b)/).slice(1)) {
    const cls = box.match(/^<div class="ctg_box([^"]*)"/)?.[1] ?? ''
    const rawCat = plainText(box.match(/<div class="ctgTitle">([\s\S]*?)<\/div>/)?.[1] ?? '')
    if (!rawCat || SKIP_MENU_CATEGORIES.has(rawCat)) continue
    const category = rawCat.replace(/掲示板$/, '').trim()
    if (!category) continue
    const boards: AreaMenuBoard[] = []
    const seen = new Set<string>()
    for (const m of box.matchAll(/<a\b[^>]*\shref="\/thr_tl\/[^"]*?\/ctgid=(\d{1,6})\/bid=(\d{1,8})\/[^"]*"[^>]*>([\s\S]*?)<\/a>/g)) {
      const board = `${m[1]}_${m[2]}`
      if (!BOARD_RE.test(board) || seen.has(board)) continue
      const titleSpan = m[3].match(/<span class="ctg_menu_list_title">([\s\S]*?)<\/span>/)?.[1]
      const title = plainText(titleSpan ?? m[3])
      if (!title) continue
      seen.add(board)
      boards.push({ board, title })
    }
    if (boards.length) sections.push({ category, whole: /\bborder_whole\b/.test(cls), boards })
  }
  return sections
}

function unpackRows(rows: string): AreaMenuBoard[] {
  const out: AreaMenuBoard[] = []
  for (const line of rows.split('\n')) {
    const tab = line.indexOf('\t')
    if (tab <= 0) continue
    const board = line.slice(0, tab)
    const title = line.slice(tab + 1).trim()
    if (BOARD_RE.test(board) && title) out.push({ board, title })
  }
  return out
}

/**
 * Builds Siki's 2-level BBSMenu: national shared categories first, followed by per-area
 * local board categories. When a live Tokyo areamenu is supplied, national shared boards
 * and Tokyo local boards are refreshed from it while other areas come from the bundled catalog.
 */
export function buildBoardMenu(liveSections?: AreaMenuSection[]): BoardMenuCategory[] {
  const nationalSnapshot = NATIONAL_BOARD_SNAPSHOT.map(([category, rows]) => ({ category, boards: unpackRows(rows) }))
  const localAreas = LOCAL_AREA_BOARDS.map(([acode, category, rows]) => ({ acode, category, boards: unpackRows(rows) }))

  const nationalKnownIds = new Set(nationalSnapshot.flatMap(c => c.boards.map(b => b.board)))
  const tokyoKnownLocalIds = new Set(localAreas.find(a => a.acode === 3)?.boards.map(b => b.board) ?? [])
  const otherAreaLocalIds = new Set(localAreas.filter(a => a.acode !== 3).flatMap(a => a.boards.map(b => b.board)))

  const categories: BoardMenuCategory[] = []
  const seen = new Set<string>()
  const pushCategory = (category: string, list: AreaMenuBoard[]) => {
    const boards: BoardMenuEntry[] = []
    for (const item of list) {
      if (seen.has(item.board)) continue
      seen.add(item.board)
      boards.push({ title: item.title, url: boardPageUrl({ type: 'board', host: HOST, board: item.board }, 1) })
    }
    if (boards.length) categories.push({ category, boards })
  }

  let liveTokyoLocal: AreaMenuBoard[] = []
  let usedLiveNational = false
  if (liveSections?.length) {
    const liveNational: { category: string, boards: AreaMenuBoard[] }[] = []
    for (const sec of liveSections) {
      const nat: AreaMenuBoard[] = []
      for (const b of sec.boards) {
        if (otherAreaLocalIds.has(b.board)) continue
        if (tokyoKnownLocalIds.has(b.board) || (!sec.whole && !nationalKnownIds.has(b.board))) {
          liveTokyoLocal.push(b)
        } else {
          nat.push(b)
        }
      }
      if (nat.length) liveNational.push({ category: sec.category, boards: nat })
    }
    if (liveNational.length) {
      usedLiveNational = true
      for (const sec of liveNational) pushCategory(sec.category, sec.boards)
    }
  }

  if (!usedLiveNational) {
    for (const sec of nationalSnapshot) pushCategory(sec.category, sec.boards)
  }

  for (const area of localAreas) {
    const list = area.acode === 3 && liveTokyoLocal.length ? liveTokyoLocal : area.boards
    pushCategory(area.category, list)
  }

  return categories
}

/** "🚨事件・事故ニュース" from "🚨事件・事故ニュース掲示板｜爆サイ.com東京版". */
export function boardTitle(html: string): string | undefined {
  const title = plainText(html.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '')
  return title.match(/^(.+?)掲示板｜.*?爆サイ\.com/)?.[1]?.trim() || undefined
}

const MINUTE = 60000
const DAY = 86400000

/** "5分前", "3時間前", "2日前", "04/29" or "2026/11/28" in a thread list. */
export function listTime(text: string, ctx: SiteContext): number | undefined {
  // The reference time (now), with Siki's clock in tests.
  const now = ctx.date.parse('0', 'S') ?? Date.now()
  const ago = text.match(/(\d+)\s*(秒|分|時間|日)前/)
  if (ago) return now - Number(ago[1]) * { 秒: 1000, 分: MINUTE, 時間: 60 * MINUTE, 日: DAY }[ago[2] as '秒']
  const full = text.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/)
  if (full) return ctx.date.parse(`${full[1]}/${full[2]}/${full[3]}`, 'yyyy/M/d')
  const short = text.match(/(\d{1,2})\/(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/)
  if (!short) return
  const year = new Date(now).getFullYear()
  const at = (y: number) => ctx.date.parse(`${y}/${short[1]}/${short[2]} ${short[3] ?? '0'}:${short[4] ?? '00'}`, 'yyyy/M/d H:mm')
  const thisYear = at(year)
  // A date ahead of today is last year's.
  return thisYear !== undefined && thisYear > now + DAY ? at(year - 1) : thisYear
}

/**
 * The page the list's 次のページ link leads to, when it comes after `page`. The site
 * numbers the first page 2 and links p=3 from it; a link that does not go further (as
 * when the site shows the first page for a page number it ignores) ends the list.
 */
export function nextListPage(html: string, page: number): number | undefined {
  const link = html.match(/<span class="paging_nextlink"><a href="[^"]*\/p=(\d{1,6})\/"/) ??
    html.match(/<div class="paging_nex_res_and_button"><a href="[^"]*\/p=(\d{1,6})\/"/)
  const next = link ? Number(link[1]) : undefined
  return next !== undefined && next > page ? next : undefined
}

/** Thread list entries: the picture layout (img_thlist, weather) and the text layout (thrListInner). */
export function parseThreadList(html: string, ctx: SiteContext): ThreadRow[] {
  const start = Math.max(html.indexOf('id="threadListField"'), html.indexOf('id="thrListInner"'))
  if (start < 0) return []
  const pager = html.indexOf('<div class="paging', start)
  const list = html.slice(start, pager < 0 ? undefined : pager)
  const rows: ThreadRow[] = []
  const items = list.split(/(?=<div class="img_thlist">|<li data-tid="\d+"|<td class="weather_archive_box">)/).slice(1)
  for (const item of items) {
    const link = item.match(/<a href="\/thr_res\/[^"]*?\/tid=(\d{1,12})\/[^"]*"(?:[^>]*?\stitle="([^"]*)")?[^>]*>([\s\S]*?)<\/a>/)
    if (!link) continue
    const title = decodeEntities(link[2] ?? '').trim() || plainText(link[3])
    if (!title) continue
    const comments = item.match(/レス数<\/span>[\s\S]*?<span>([\d,]+)<\/span>/)?.[1]
    // The count is of comments; Siki also counts the top post.
    const row: ThreadRow = { threadkey: link[1], title, resCount: (comments ? Number(comments.replace(/,/g, '')) : 0) + 1 }
    const text = plainText(item.replace(/<span class="(?:chart|comment)_balloon[^"]*">[^<]*<\/span>/g, ''))
    const updatedAt = listTime(text.split(/閲覧数|レス数/)[0] ?? '', ctx)
    if (updatedAt !== undefined) row.updatedAt = updatedAt
    const picture = item.match(/<img\b[^>]*?\s(?:data-original|src)="(https:\/\/img2\.bakusai\.com\/m\/imagebbs\/[^"]+)"/)?.[1]
    if (picture) row.thumbnail = picture
    rows.push(row)
  }
  return rows
}

export type Comment = { siteNum: number, post: Post }

type ReadPage = { page: number, data: ThreadPageData }

/** The page holding post num: page n has the top post (page 1) and posts 50(n-1)+2 to 50n+1. */
export function pageOf(num: number): number {
  return Math.max(1, Math.ceil((num - 1) / PAGE_SIZE))
}

/** The page of a thread's last post, for a thread of `total` posts. */
export const lastPage = (total: number) => pageOf(Math.max(1, total))

/**
 * The posts of the pages read, in order. A comment the site no longer shows leaves a gap,
 * filled with a deleted post; so does one missing at the end of a page before the last.
 */
export function pagePosts(pages: ReadPage[], last: number): Post[] {
  const posts: Post[] = []
  let prev = 0
  for (const { page, data } of [...pages].sort((a, b) => a.page - b.page)) {
    const first = (page - 1) * PAGE_SIZE + 2, end = page * PAGE_SIZE + 1
    if (page === 1 && data.top) {
      posts.push({ ...data.top, num: 1, postId: '0' })
      prev = 1
    }
    prev = Math.max(prev, first - 1)
    const gaps = (to: number) => { for (let n = prev + 1; n < to; n++) posts.push({ num: n, name: '', body: '', deleted: true }) }
    for (const c of data.comments) {
      const num = c.siteNum + 1
      if (num <= prev || num > end) continue
      gaps(num)
      posts.push(c.post)
      prev = num
    }
    if (page < last) gaps(end + 1)
  }
  return posts
}

export type ThreadPageData = {
  title?: string
  top?: Omit<Post, 'num'>
  comments: Comment[]
  /** Comments in the thread, as the page says. */
  total: number
  form?: SiteForm
}

const siteTime = (text: string | undefined) => {
  const m = text?.trim().match(/^(\d{4})\/(\d{1,2})\/(\d{1,2}) (\d{1,2}):(\d{2})$/)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime() : undefined
}

const nameText = (html: string | undefined) => escapeHtml(plainText(html ?? '').replace(/^\[(.*)\]$/, '$1').trim())

/** A thread page: its top post (on every page), its comments, the comment count and the reply form. */
export function parseThreadPage(html: string): ThreadPageData {
  const data: ThreadPageData = { comments: [], total: Number(html.match(/class="res-count">\s*(\d+)/)?.[1] ?? 0) }
  data.form = parseForm(html, /\/thr_cp\//)
  data.title = plainText(html.match(/id="title_thr"[^>]*>[\s\S]*?<strong\b[^>]*>([\s\S]*?)<\/strong>/)?.[1] ?? '') || undefined

  const topStart = html.indexOf('<dl id="thr_top">')
  if (topStart >= 0) {
    const listStart = html.indexOf('id="res_list"', topStart)
    const top = html.slice(topStart, listStart < 0 ? undefined : listStart)
    const bodyStart = top.search(/<div id="threadBody"/)
    let body = ''
    if (bodyStart >= 0) {
      const open = top.indexOf('>', bodyStart) + 1
      const end = top.indexOf('</dd>', open)
      body = top.slice(open, end < 0 ? undefined : end).replace(/<div id="newsRecommendBbs">[\s\S]*$/, '')
    }
    // Picture threads describe the picture instead.
    if (!plainText(body)) body = top.match(/<div class="shooting_work_overview">([\s\S]*?)<\/div>/)?.[1] ?? ''
    if (!plainText(body)) body = escapeHtml(data.title ?? '')
    const picture = top.match(/<div id="threadImg"[\s\S]*?(?:\shref="(https:\/\/img2\.bakusai\.com\/m\/imagebbs\/[^"]+)"|data-original="(https:\/\/img2\.bakusai\.com\/m\/imagebbs\/[^"]+)")/)
    const pictures = picture ? [fullPicture(decodeEntities(picture[1] ?? picture[2]))] : []
    const postedAt = siteTime(html.match(/class="posts" itemprop="datePublished">([^<]*)</)?.[1])
    data.top = {
      name: nameText(top.match(/<dd class="name\s*"[^>]*>([\s\S]*?)(?:<\/dd>|<div)/)?.[1]),
      body: bodyHtml(body, n => n + 1, pictures),
      ...(postedAt !== undefined ? { postedAt } : {}),
    }
  }

  const listStart = html.indexOf('id="res_list"')
  if (listStart < 0) return data
  const listEnd = html.indexOf('id="new_res"', listStart)
  const list = html.slice(listStart, listEnd < 0 ? undefined : listEnd)
  const seen = new Set<number>()
  for (const block of list.split(/(?=<div class="article\b)/).slice(1)) {
    const siteNum = Number(block.match(/^<div class="article\b[^>]*\sid="res(\d{1,4})"/)?.[1] ?? NaN)
    if (!Number.isInteger(siteNum) || siteNum < 1 || seen.has(siteNum)) continue
    seen.add(siteNum)
    const bodyStart = block.search(/<div class="resbody"/)
    let raw = ''
    if (bodyStart >= 0) {
      const open = block.indexOf('>', bodyStart) + 1
      const end = block.indexOf('</dd>', open)
      raw = block.slice(open, end < 0 ? undefined : end)
    }
    const pictures = [...raw.matchAll(/<img\b[^>]*?\s(?:data-original|src)="(https:\/\/img2\.bakusai\.com\/m\/imagebbs\/[^"]+)"/g)]
      .map(p => fullPicture(decodeEntities(p[1])))
    const post: Post = {
      num: siteNum + 1,
      name: nameText(block.match(/<dd class="name">([\s\S]*?)<\/dd>/)?.[1]) || NONAME,
      body: bodyHtml(raw.replace(/<img\b[^>]*>/g, ''), n => n + 1, pictures),
      postId: String(siteNum),
    }
    const postedAt = siteTime(block.match(/itemprop="commentTime">([^<]*)</)?.[1])
    if (postedAt !== undefined) post.postedAt = postedAt
    data.comments.push({ siteNum, post })
  }
  data.comments.sort((a, b) => a.siteNum - b.siteNum)
  return data
}
