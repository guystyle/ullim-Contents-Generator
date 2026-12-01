import instaExamples from '@/data/insta-examples.json'

/* ────────────────────────────────────────────────────────────
   Real published captions — fetched live from the Instagram API
   (INSTAGRAM_ACCESS_TOKEN), cached in memory, with the committed
   src/data/insta-examples.json as fallback.
   ──────────────────────────────────────────────────────────── */

type Brand = 'ullim' | 'dfz'

export interface ExampleBuckets {
  artistCaptions: string[]
  posterCaptions: string[]
  closingVerbs: string[] // imperative endings learned from ALL published artist captions
  closingSentences: string[] // every published closing sentence, newest first
}
export type RealExamples = Record<Brand, ExampleBuckets>

const FALLBACK_EXAMPLES: RealExamples = {
  ullim: { ...instaExamples.ullim, closingVerbs: [], closingSentences: [] },
  dfz: { ...instaExamples.dfz, closingVerbs: [], closingSentences: [] },
}

// How many recent posts per brand × type go into prompts as tone examples.
const MAX_EXAMPLES = { artistCaptions: 8, posterCaptions: 6 }
const IG_CACHE_TTL = 1000 * 60 * 60 * 12 // 12h
let igCache: { data: RealExamples; at: number } | null = null

// DJ name → Instagram handle, learned from every published caption
// ("👤 ESCBR @dj_escbr", lineup lines "21:00 ESCBR @dj_escbr"). Newest post wins.
let handleMap: Map<string, string> = new Map()

const nameKey = (n: string) =>
  n.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9가-힣]/g, '')

function buildHandleMap(media: { caption?: string; timestamp: string }[]): Map<string, string> {
  const map = new Map<string, string>()
  const sorted = [...media].sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1))
  for (const m of sorted) {
    for (const raw of (m.caption ?? '').split('\n')) {
      const line = raw.trim()
      if (!line || line.startsWith('📍')) continue
      const hit = line.match(/^(?:👤\s*)?(?:\d{1,2}:\d{2}\s+)?([^@]+?)\s+(@[\w.]+)\s*$/)
      if (!hit) continue
      const key = nameKey(hit[1])
      if (key && !map.has(key)) map.set(key, hit[2])
    }
  }
  return map
}

// Look up a DJ's handle from past posts ('' if never posted).
export async function lookupHandle(name: string): Promise<string> {
  await fetchRealExamples()
  return handleMap.get(nameKey(name)) ?? ''
}

// Diagnostics for /api/insta-status
let lastSource: 'live' | 'cache' | 'fallback' | 'none' = 'none'
let lastError: string | null = null
let lastFetchAt: string | null = null

const isDfzCaption = (t: string) => /dfz|duty\s*free\s*zone/i.test(t)
const isArtistCaption = (t: string) => /(을|를)\s*소개합니다/.test(t)
const isPosterCaption = (t: string) => /english below/i.test(t) || /presents\s*:/i.test(t)

// Closing verbs rejected by the team — never learned or used, even if they appear in a post.
export const BLOCKED_VERBS = ['굴복하세요']

// Closing sentence = the paragraph right before the "ullim presents" info block.
export function closingSentence(caption: string): string {
  const paras = caption.split(/\n\s*\n/).map((p) => p.trim())
  const i = paras.findIndex((p) => /^ullim presents/i.test(p))
  return i > 0 ? paras[i - 1] : ''
}

// Final imperative verb phrase of a closing sentence, e.g. "…흐름에 몸을 맡기세요." → "몸을 맡기세요".
// Softer "~해 보세요" endings are skipped (house style is the firm "~하세요").
export function closingVerb(sentence: string): string {
  // Keep a leading object with the verb ("길을 잃으세요", "몸을 맡기세요"), not just the last word.
  const m = sentence.match(/((?:[가-힣]+[을를]\s+)?[가-힣]+세요)[.!]?\s*$/)
  if (!m || /보세요$/.test(m[1])) return ''
  return m[1].replace(/\s+/g, ' ')
}

export async function fetchRealExamples(): Promise<RealExamples> {
  const token = process.env.INSTAGRAM_ACCESS_TOKEN
  if (!token) {
    lastSource = 'fallback'
    lastError = 'INSTAGRAM_ACCESS_TOKEN not set'
    return FALLBACK_EXAMPLES
  }
  if (igCache && Date.now() - igCache.at < IG_CACHE_TTL) {
    lastSource = 'cache'
    return igCache.data
  }

  try {
    const media: { caption?: string; timestamp: string }[] = []
    let url: string | null =
      `https://graph.instagram.com/v25.0/me/media?fields=caption,timestamp&limit=100&access_token=${token}`
    while (url) {
      const res: Response = await fetch(url)
      if (!res.ok) {
        const body = await res.text().catch(() => '')
        throw new Error(`Instagram API ${res.status}: ${body.slice(0, 200)}`)
      }
      const json: { data?: { caption?: string; timestamp: string }[]; paging?: { next?: string } } =
        await res.json()
      media.push(...(json.data ?? []))
      url = json.paging?.next ?? null
    }

    const buckets: Record<Brand, { artistCaptions: { c: string; t: string }[]; posterCaptions: { c: string; t: string }[] }> = {
      ullim: { artistCaptions: [], posterCaptions: [] },
      dfz: { artistCaptions: [], posterCaptions: [] },
    }
    for (const m of media) {
      const caption = m.caption?.trim()
      if (!caption) continue
      const brand: Brand = isDfzCaption(caption) ? 'dfz' : 'ullim'
      if (isArtistCaption(caption)) buckets[brand].artistCaptions.push({ c: caption, t: m.timestamp })
      else if (isPosterCaption(caption)) buckets[brand].posterCaptions.push({ c: caption, t: m.timestamp })
    }
    const trim = (arr: { c: string; t: string }[], n: number) =>
      arr.sort((a, b) => (a.t < b.t ? 1 : -1)).slice(0, n).map((x) => x.c)
    // Every published closing sentence, newest first (the closing line learns from all posts).
    const closings = (arr: { c: string; t: string }[]) =>
      Array.from(new Set([...arr].sort((a, b) => (a.t < b.t ? 1 : -1)).map((x) => closingSentence(x.c)).filter(Boolean)))

    // Learn closing verbs from every published artist caption (accumulates as posts grow).
    const verbs = (arr: { c: string }[]) =>
      Array.from(new Set(arr.map((x) => closingVerb(closingSentence(x.c))).filter((v) => v && !BLOCKED_VERBS.includes(v))))

    const data: RealExamples = {
      ullim: {
        closingVerbs: verbs(buckets.ullim.artistCaptions),
        closingSentences: closings(buckets.ullim.artistCaptions),
        artistCaptions: trim(buckets.ullim.artistCaptions, MAX_EXAMPLES.artistCaptions),
        posterCaptions: trim(buckets.ullim.posterCaptions, MAX_EXAMPLES.posterCaptions),
      },
      dfz: {
        closingVerbs: verbs(buckets.dfz.artistCaptions),
        closingSentences: closings(buckets.dfz.artistCaptions),
        artistCaptions: trim(buckets.dfz.artistCaptions, MAX_EXAMPLES.artistCaptions),
        posterCaptions: trim(buckets.dfz.posterCaptions, MAX_EXAMPLES.posterCaptions),
      },
    }
    handleMap = buildHandleMap(media)
    igCache = { data, at: Date.now() }
    lastSource = 'live'
    lastError = null
    lastFetchAt = new Date().toISOString()
    return data
  } catch (e) {
    // Keep serving the last good fetch (or the committed fallback) on any failure.
    lastError = e instanceof Error ? e.message : String(e)
    lastSource = igCache ? 'cache' : 'fallback'
    return igCache?.data ?? FALLBACK_EXAMPLES
  }
}

export function getInstaStatus() {
  return {
    tokenConfigured: !!process.env.INSTAGRAM_ACCESS_TOKEN,
    lastSource,
    lastError,
    lastSuccessfulFetchAt: lastFetchAt,
  }
}

export function realExamples(examples: RealExamples, brand: Brand, kind: 'artistCaptions' | 'posterCaptions'): string {
  const stem = (v: string) => v.replace(/세요$/, '')
  // Skip posts whose closing uses a blocked verb, so the examples don't teach it back.
  const list = (examples[brand]?.[kind] ?? []).filter(
    (c) => !BLOCKED_VERBS.some((v) => closingSentence(c).includes(stem(v)))
  )
  if (!list.length) return ''
  return [
    ``,
    `# Real published captions (these are ACTUAL posts — match their tone, rhythm and vocabulary exactly)`,
    list.map((c: string, i: number) => `--- example ${i + 1} ---\n${c}`).join('\n\n'),
  ].join('\n')
}
