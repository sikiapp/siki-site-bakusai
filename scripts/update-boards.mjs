// Fetches /areamenu/acode=<n>/ for all domestic areas at a polite interval and writes
// src/boardsCatalog.ts (national shared boards + per-area local boards).
//
// Usage: node scripts/update-boards.mjs

import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ORIGIN = 'https://bakusai.com'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const DELAY_MS = 2800

const AREAS = [
  { acode: 1, name: '北海道' },
  { acode: 14, name: '北東北' },
  { acode: 2, name: '南東北' },
  { acode: 15, name: '北関東' },
  { acode: 17, name: '南関東' },
  { acode: 3, name: '東京' },
  { acode: 4, name: '甲信越' },
  { acode: 19, name: '東海' },
  { acode: 5, name: '愛知' },
  { acode: 6, name: '北陸' },
  { acode: 18, name: '関西' },
  { acode: 7, name: '大阪' },
  { acode: 12, name: '山陰' },
  { acode: 8, name: '山陽' },
  { acode: 9, name: '四国' },
  { acode: 10, name: '福岡' },
  { acode: 20, name: '北部九州' },
  { acode: 16, name: '南部九州' },
  { acode: 11, name: '沖縄' },
]

const decodeEntities = s => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&nbsp;|&ensp;|&emsp;|&thinsp;/g, ' ')
  .replace(/&amp;/g, '&')

const plainText = html => decodeEntities(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim()

const normalizeCategory = raw => raw.replace(/掲示板$/, '').trim()

function parseAreaMenu(html) {
  const sections = []
  const boxes = html.split(/(?=<div class="ctg_box\b)/).slice(1)
  for (const box of boxes) {
    const rawCat = plainText(box.match(/<div class="ctgTitle">([\s\S]*?)<\/div>/)?.[1] ?? '')
    if (!rawCat || rawCat === '全部から検索' || rawCat === '最新' || rawCat === 'ピックアップ') continue
    const category = normalizeCategory(rawCat)
    const boards = []
    const seen = new Set()
    for (const m of box.matchAll(/<a\b[^>]*\shref="(\/thr_tl\/[^"]*?\/ctgid=(\d{1,6})\/bid=(\d{1,8})\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/g)) {
      const board = `${m[2]}_${m[3]}`
      if (seen.has(board)) continue
      const titleSpan = m[4].match(/<span class="ctg_menu_list_title">([\s\S]*?)<\/span>/)?.[1]
      const title = plainText(titleSpan ?? m[4])
      if (!title) continue
      seen.add(board)
      boards.push({ board, title })
    }
    if (boards.length) sections.push({ category, boards })
  }
  return sections
}

async function main() {
  const areaData = []
  const boardAreaCount = new Map()

  for (let i = 0; i < AREAS.length; i++) {
    const area = AREAS[i]
    if (i > 0) await new Promise(r => setTimeout(r, DELAY_MS))
    const url = `${ORIGIN}/areamenu/acode=${area.acode}/`
    const res = await fetch(url, { headers: { 'user-agent': UA } })
    const html = await res.text()
    if (res.status !== 200 || /<title>\s*アクセスエラー/.test(html)) {
      throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`)
    }
    const sections = parseAreaMenu(html)
    const uniqueBoards = new Set()
    for (const sec of sections) {
      for (const b of sec.boards) {
        if (!uniqueBoards.has(b.board)) {
          uniqueBoards.add(b.board)
          boardAreaCount.set(b.board, (boardAreaCount.get(b.board) ?? 0) + 1)
        }
      }
    }
    areaData.push({ area, sections })
    console.log(`[${i + 1}/${AREAS.length}] acode=${area.acode} (${area.name}): ${uniqueBoards.size} boards in ${sections.length} categories`)
  }

  // Boards appearing in at least half the areas are national shared boards.
  const nationalThreshold = Math.ceil(AREAS.length / 2)
  const nationalIds = new Set(
    [...boardAreaCount.entries()].filter(([, count]) => count >= nationalThreshold).map(([id]) => id)
  )
  const intermediate = [...boardAreaCount.entries()].filter(([, c]) => c > 1 && c < nationalThreshold)
  console.log(`National (>=${nationalThreshold} areas): ${nationalIds.size}, Intermediate (2..${nationalThreshold - 1}): ${intermediate.length}`)

  // Build national categories using Tokyo (acode=3) ordering, filling any remaining national boards from other areas.
  const orderedAreas = [
    ...areaData.filter(d => d.area.acode === 3),
    ...areaData.filter(d => d.area.acode !== 3),
  ]
  const nationalByCat = new Map()
  const nationalSeen = new Set()
  for (const { sections } of orderedAreas) {
    for (const sec of sections) {
      for (const b of sec.boards) {
        if (!nationalIds.has(b.board) || nationalSeen.has(b.board)) continue
        nationalSeen.add(b.board)
        let list = nationalByCat.get(sec.category)
        if (!list) nationalByCat.set(sec.category, list = [])
        list.push(b)
      }
    }
  }
  const nationalCategories = [...nationalByCat.entries()].map(([category, boards]) => ({ category, boards }))

  // Build per-area local boards (preserving AREAS order and excluding national boards).
  const localAssigned = new Set()
  const localCategories = []
  for (const { area, sections } of areaData) {
    const boards = []
    for (const sec of sections) {
      for (const b of sec.boards) {
        if (nationalIds.has(b.board) || localAssigned.has(b.board)) continue
        localAssigned.add(b.board)
        boards.push(b)
      }
    }
    if (boards.length) localCategories.push({ acode: area.acode, category: area.name, boards })
  }

  const totalNational = nationalCategories.reduce((n, c) => n + c.boards.length, 0)
  const totalLocal = localCategories.reduce((n, c) => n + c.boards.length, 0)
  console.log(`Summary: ${nationalCategories.length} national categories (${totalNational} boards), ${localCategories.length} local area categories (${totalLocal} boards), total=${totalNational + totalLocal}`)

  const encodeRows = boards => boards.map(b => `${b.board}\t${b.title}`).join('\n')
  const out = `// Generated by scripts/update-boards.mjs (${new Date().toISOString().slice(0, 10)}).
// Compact snapshot of 爆サイ.com national categories and per-area local boards.

export type PackedCategory = readonly [category: string, rows: string]
export type PackedAreaCategory = readonly [acode: number, category: string, rows: string]

/** National shared boards grouped by category (fallback when live fetch fails). */
export const NATIONAL_BOARD_SNAPSHOT: readonly PackedCategory[] = [
${nationalCategories.map(c => `  [${JSON.stringify(c.category)}, ${JSON.stringify(encodeRows(c.boards))}],`).join('\n')}
]

/** Per-area local boards for all ${localCategories.length} domestic areas. */
export const LOCAL_AREA_BOARDS: readonly PackedAreaCategory[] = [
${localCategories.map(c => `  [${c.acode}, ${JSON.stringify(c.category)}, ${JSON.stringify(encodeRows(c.boards))}],`).join('\n')}
]
`

  const here = dirname(fileURLToPath(import.meta.url))
  const outPath = join(here, '..', 'src', 'boardsCatalog.ts')
  writeFileSync(outPath, out, 'utf8')
  console.log(`Wrote ${outPath} (${Buffer.byteLength(out)} bytes)`)
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
