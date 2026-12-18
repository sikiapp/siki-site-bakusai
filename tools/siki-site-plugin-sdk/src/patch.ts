// Checks for patch plugins (siki.type "patch"), which replace only the requests of a
// built-in interpreter. See docs/Site_Plugin_5ch_Patch_Plan.md §4.
import { onDomains } from './fetch'
import { PATCH_PARTS } from './manifest'
import type {
  PatchBoardRequest, PatchBoardResult, PatchPostResult, PatchThreadRequest, PatchThreadResult, SitePatch, SitePatchManifest,
} from './types'

/** Where a patch's functions and its siki.patch.parts disagree; empty when they agree. */
export function patchHandlerProblems(patch: SitePatchManifest | undefined, plugin: Partial<SitePatch> | undefined): string[] {
  const problems: string[] = []
  for (const part of PATCH_PARTS) {
    const declared = !!patch?.parts.includes(part)
    const present = typeof plugin?.[part] === 'function'
    if (declared && !present) problems.push(`siki.patch.parts lists ${part} but the plugin does not export ${part}`)
    if (!declared && present) problems.push(`the plugin exports ${part} but siki.patch.parts does not list it`)
  }
  return problems
}

export type PatchCheck<T> = { ok: true, value: T } | { ok: false, problem: string }

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isStatus = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 100 && (v as number) <= 599

/** Header names in lower case, as Siki reads them; values that are not strings are dropped. */
export function patchHeaders(headers: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!isObject(headers)) return out
  for (const [k, v] of Object.entries(headers)) if (typeof v === 'string') out[k.toLowerCase()] = v
  return out
}

/** A record of string values, else undefined. */
function stringRecord(value: unknown): Record<string, string> | undefined {
  if (!isObject(value)) return undefined
  const entries = Object.entries(value)
  return entries.every(([, v]) => typeof v === 'string') ? Object.fromEntries(entries) as Record<string, string> : undefined
}

export function checkPatchBoardResult(value: unknown, req: Pick<PatchBoardRequest, 'accepts'>): PatchCheck<PatchBoardResult> {
  if (!isObject(value)) return { ok: false, problem: 'board returned neither null nor an object' }
  if (!isStatus(value.status)) return { ok: false, problem: `board returned an invalid status ${JSON.stringify(value.status)}` }
  if (typeof value.text !== 'string') return { ok: false, problem: 'board returned no text' }
  if (!req.accepts.includes(value.format as any)) {
    return { ok: false, problem: `board returned format ${JSON.stringify(value.format)}; this request accepts ${req.accepts.join(', ')}` }
  }
  return { ok: true, value: { status: value.status, headers: patchHeaders(value.headers), text: value.text, format: value.format as PatchBoardResult['format'] } }
}

export function checkPatchThreadResult(value: unknown, req: Pick<PatchThreadRequest, 'range'>): PatchCheck<PatchThreadResult> {
  if (!isObject(value)) return { ok: false, problem: 'thread returned neither null nor an object' }
  if (value.rangeMismatch !== undefined && typeof value.rangeMismatch !== 'boolean') return { ok: false, problem: 'thread returned a rangeMismatch that is not a boolean' }
  if (value.rangeMismatch) {
    if (!req.range) return { ok: false, problem: 'thread returned rangeMismatch for a request without a range' }
    return { ok: true, value: { status: 206, text: '', rangeMismatch: true } }
  }
  if (!isStatus(value.status)) return { ok: false, problem: `thread returned an invalid status ${JSON.stringify(value.status)}` }
  if (typeof value.text !== 'string') return { ok: false, problem: 'thread returned no text' }
  if (value.partial !== undefined && typeof value.partial !== 'boolean') return { ok: false, problem: 'thread returned a partial that is not a boolean' }
  if (value.partial && (!req.range || value.status !== 206)) return { ok: false, problem: 'thread returned partial without a range request or without status 206' }
  if (!value.partial && value.status === 206) return { ok: false, problem: 'thread returned status 206 without partial' }
  if (value.totalBytes !== undefined && !(Number.isSafeInteger(value.totalBytes) && (value.totalBytes as number) >= 0)) {
    return { ok: false, problem: `thread returned an invalid totalBytes ${JSON.stringify(value.totalBytes)}` }
  }
  return {
    ok: true,
    value: {
      status: value.status, headers: patchHeaders(value.headers), text: value.text,
      ...(value.partial ? { partial: true } : {}),
      ...(value.totalBytes !== undefined ? { totalBytes: value.totalBytes as number } : {}),
    },
  }
}

export function checkPatchPostResult(value: unknown, domains: string[]): PatchCheck<PatchPostResult> {
  if (!isObject(value)) return { ok: false, problem: 'post returned neither null nor an object' }
  const result: PatchPostResult = {}
  if (value.url !== undefined) {
    let url: URL | undefined
    try { url = new URL(String(value.url)) } catch { /* reported below */ }
    if (typeof value.url !== 'string' || !url || url.protocol !== 'https:' || url.username || url.password || !onDomains(url.hostname, domains)) {
      return { ok: false, problem: 'post returned a url that is not https on siki.domains' }
    }
    result.url = value.url
  }
  if (value.form !== undefined) {
    const form = stringRecord(value.form)
    if (!form) return { ok: false, problem: 'post returned a form whose values are not all strings' }
    result.form = form
  }
  if (value.headers !== undefined) {
    const headers = stringRecord(value.headers)
    if (!headers) return { ok: false, problem: 'post returned headers whose values are not all strings' }
    result.headers = headers
  }
  return { ok: true, value: result }
}
