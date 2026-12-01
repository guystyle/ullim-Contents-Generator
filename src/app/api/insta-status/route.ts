import { NextResponse } from 'next/server'
import { fetchRealExamples, getInstaStatus } from '@/lib/insta-examples'
import { TEXT_MODEL, OCR_MODEL, TEXT_GEN_CONFIG } from '@/lib/models'

// Diagnostic endpoint: shows whether the live Instagram few-shot pipeline works.
// Protected by the site login (middleware), same as the rest of the app.
// Must not be statically prerendered — it reports live runtime state.
export const dynamic = 'force-dynamic'

export async function GET() {
  const examples = await fetchRealExamples()
  return NextResponse.json({
    ...getInstaStatus(),
    models: {
      text: TEXT_MODEL,
      ocr: OCR_MODEL,
      thinkingLevel: (TEXT_GEN_CONFIG as { thinkingConfig?: { thinkingLevel?: string } }).thinkingConfig?.thinkingLevel,
    },
    exampleCounts: {
      ullim: {
        artistCaptions: examples.ullim.artistCaptions.length,
        posterCaptions: examples.ullim.posterCaptions.length,
      },
      dfz: {
        artistCaptions: examples.dfz.artistCaptions.length,
        posterCaptions: examples.dfz.posterCaptions.length,
      },
    },
    examples,
  })
}
