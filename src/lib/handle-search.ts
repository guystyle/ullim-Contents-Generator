import { GoogleGenerativeAI, type Tool } from '@google/generative-ai'
import { TEXT_MODEL, TEXT_GEN_CONFIG } from '@/lib/models'

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '')

// Google Search grounding. The SDK's types predate `googleSearch`, but it forwards tools as-is.
const SEARCH_TOOL = { googleSearch: {} } as unknown as Tool

// Find a DJ's Instagram handle on the web. Returns '' unless the model is confident.
export async function searchHandle(name: string, bio: string): Promise<string> {
  try {
    const model = genAI.getGenerativeModel({ model: TEXT_MODEL, generationConfig: TEXT_GEN_CONFIG, tools: [SEARCH_TOOL] })
    const result = await model.generateContent(
      [
        `Find the official Instagram account of the DJ / music artist named "${name}".`,
        bio ? `Context from their bio (to tell them apart from others with the same name):\n${bio.slice(0, 400)}` : '',
        'Use Google Search. Only answer with a handle you actually found linked to this specific artist.',
        'Respond ONLY as JSON, no markdown: { "handle": "@...", "confidence": "high" | "low" }',
        'If you are not sure, respond { "handle": "", "confidence": "low" }.',
      ]
        .filter(Boolean)
        .join('\n')
    )
    const raw = result.response.text().trim().replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim()
    const m = raw.match(/\{[\s\S]*\}/)
    if (!m) return ''
    const parsed = JSON.parse(m[0]) as { handle?: string; confidence?: string }
    let handle = (parsed.handle ?? '').trim()
    if (handle && !handle.startsWith('@')) handle = `@${handle}`
    return parsed.confidence === 'high' && /^@[\w.]+$/.test(handle) ? handle : ''
  } catch {
    return ''
  }
}
