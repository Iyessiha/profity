import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

export async function POST() {
  return NextResponse.json({
    success: false,
    error: 'Ce moyen de paiement n’est pas disponible pour le moment.',
  }, { status: 410 })
}
