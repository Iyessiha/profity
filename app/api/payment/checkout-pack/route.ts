import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

// Credit-pack checkout is intentionally disabled until the canonical pack
// catalogue and payment webhook support it end-to-end. Never accept money for
// a pack that cannot be credited safely.
export async function POST() {
  return NextResponse.json({
    success: false,
    error: 'Les packs de crédits ne sont pas disponibles pour le moment.',
  }, { status: 410 })
}
