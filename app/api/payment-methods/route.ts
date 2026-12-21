import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

function unavailable() {
  return NextResponse.json({
    success: false,
    error: 'La gestion des moyens de paiement enregistrés n’est pas disponible.',
  }, { status: 410 })
}

export const GET = unavailable
export const POST = unavailable
export const PATCH = unavailable
export const DELETE = unavailable
