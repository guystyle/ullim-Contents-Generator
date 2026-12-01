import { GoogleGenerativeAI } from '@google/generative-ai'
import { NextRequest, NextResponse } from 'next/server'
import { OCR_MODEL } from '@/lib/models'
import { lookupHandle } from '@/lib/insta-examples'
import { searchHandle } from '@/lib/handle-search'

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '')

export const maxDuration = 60

const clean = (s: unknown) => (typeof s === 'string' ? s.trim().replace(/^["'`]+|["'`]+$/g, '').trim() : '')

// Reads the DJ name, Instagram handle (if printed) and intro text off a carousel card image.
// When the image has no handle, falls back to the handle used in past posts.
export async function POST(req: NextRequest) {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return NextResponse.json({ error: 'GEMINI_API_KEY is not configured' }, { status: 500 })
    }
    const { image, mimeType } = (await req.json()) as { image?: string; mimeType?: string }
    if (!image) return NextResponse.json({ error: 'Missing image' }, { status: 400 })

    const model = genAI.getGenerativeModel({ model: OCR_MODEL })
    const result = await model.generateContent([
      { inlineData: { data: image, mimeType: mimeType || 'image/jpeg' } },
      [
        'This image is an Instagram carousel artwork (two slides side by side) introducing a DJ.',
        'Extract three things, exactly as written in the image:',
        '- name: the DJ/artist name shown as the title (empty if none).',
        '- handle: the artist\'s Instagram @handle if printed (empty if none). Never guess one.',
        '- bio: ONLY the artist introduction body text (Korean and/or English), keeping wording and line breaks.',
        '  Exclude from bio: the name title, dates, venue, @handles, logos, event names, decorative text.',
        'Do not translate, summarize, or invent anything.',
        'Respond ONLY as JSON, no markdown: { "name": "...", "handle": "...", "bio": "..." }',
      ].join('\n'),
    ])

    const raw = result.response.text().trim().replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim()
    let parsed: { name?: unknown; handle?: unknown; bio?: unknown } = {}
    try {
      parsed = JSON.parse(raw)
    } catch {
      parsed = { bio: raw } // model ignored JSON: treat the whole reply as the bio
    }

    const name = clean(parsed.name)
    let handle = clean(parsed.handle)
    if (handle && !handle.startsWith('@')) handle = `@${handle}`
    if (!/^@[\w.]+$/.test(handle)) handle = ''
    let handleSource: 'image' | 'history' | 'search' | '' = handle ? 'image' : ''
    if (!handle && name) {
      handle = await lookupHandle(name)
      if (handle) handleSource = 'history'
    }
    const bio = clean(parsed.bio)
    // Never posted before: look the artist up on the web.
    if (!handle && name) {
      handle = await searchHandle(name, bio)
      if (handle) handleSource = 'search'
    }

    return NextResponse.json({ text: bio, name, handle, handleSource })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
