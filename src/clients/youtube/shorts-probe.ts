import * as z from 'zod/mini'

// Interpretation of the `HEAD https://www.youtube.com/shorts/<id>` probe, kept
// free of `fetch`/`SERVER_ENV` so it can be unit tested.

const ShortsProbeKnown = z.object({ isServedAsShort: z.boolean() })
export interface ShortsProbeKnown extends z.infer<typeof ShortsProbeKnown> {}

const ShortsProbeUnknown = z.object({
  isServedAsShort: z.null(),
  /** Why the probe was inconclusive (status + redirect target), for logging. */
  detail: z.string(),
})
export interface ShortsProbeUnknown extends z.infer<typeof ShortsProbeUnknown> {}

export const ShortsProbeResult = z.union([
  ShortsProbeKnown as z.ZodMiniType<ShortsProbeKnown, ShortsProbeKnown>,
  ShortsProbeUnknown as z.ZodMiniType<ShortsProbeUnknown, ShortsProbeUnknown>,
])
export type ShortsProbeResult = ShortsProbeKnown | ShortsProbeUnknown

const YOUTUBE_ORIGIN = 'https://www.youtube.com'

// Only a redirect to YouTube's own `/watch` page means "not a short". Anything
// else (notably the EU consent wall, `consent.youtube.com/m?continue=…%2Fshorts…`)
// is inconclusive.
const isWatchRedirect = (location: string): boolean => {
  try {
    const url = new URL(location, YOUTUBE_ORIGIN)
    return /^(www\.|m\.)?youtube\.com$/.test(url.hostname) && url.pathname === '/watch'
  } catch {
    return false
  }
}

// Status plus the redirect's origin and path; the query is dropped to keep logs short.
const describeResponse = (status: number, location: string | null): string => {
  if (location == null) return String(status)
  try {
    const url = new URL(location, YOUTUBE_ORIGIN)
    return `${String(status)} -> ${url.origin}${url.pathname}`
  } catch {
    return `${String(status)} -> <unparseable location>`
  }
}

export const interpretShortsProbeResponse = ({
  status,
  location,
}: {
  status: number
  location: string | null
}): ShortsProbeResult => {
  // 200 alone doesn't prove a short: private/deleted IDs answer 200 too. That's
  // safe only because callers probe videos just listed as public/unlisted.
  if (status === 200) {
    return { isServedAsShort: true } satisfies ShortsProbeKnown
  }
  if (status >= 300 && status < 400 && location != null && isWatchRedirect(location)) {
    return { isServedAsShort: false } satisfies ShortsProbeKnown
  }
  return {
    isServedAsShort: null,
    detail: describeResponse(status, location),
  } satisfies ShortsProbeUnknown
}

const errorCode = (value: unknown): string | null => {
  if (typeof value !== 'object' || value === null || !('code' in value)) return null
  return typeof value.code === 'string' ? value.code : null
}

// Node's fetch reports network failures as a bare `TypeError: fetch failed`,
// with the actual reason (ECONNRESET, UND_ERR_CONNECT_TIMEOUT, …) on `cause`.
export const describeProbeError = (error: unknown): string => {
  if (!(error instanceof Error)) return 'unknown error'
  const head = `${error.name}: ${error.message}`
  const { cause } = error
  if (cause == null) return head
  const code = errorCode(cause)
  if (code != null) return `${head} (${code})`
  return cause instanceof Error ? `${head} (${cause.name}: ${cause.message})` : head
}

export interface ShortsProbeSummary {
  short: number
  notShort: number
  unknown: number
  /** One inconclusive probe (whichever finished first), or null when every probe answered. */
  sampleUnknownDetail: string | null
}

export const summarizeShortsProbes = (
  results: readonly ShortsProbeResult[]
): ShortsProbeSummary => {
  const summary: ShortsProbeSummary = {
    short: 0,
    notShort: 0,
    unknown: 0,
    sampleUnknownDetail: null,
  }
  for (const result of results) {
    if (result.isServedAsShort === null) {
      summary.unknown += 1
      summary.sampleUnknownDetail ??= result.detail
    } else if (result.isServedAsShort) {
      summary.short += 1
    } else {
      summary.notShort += 1
    }
  }
  return summary
}
