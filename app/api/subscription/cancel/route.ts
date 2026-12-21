import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

// Plans are paid up front for a fixed period and do not auto-renew; there is
// no recurring charge to cancel. Access ends at current_period_end.
export async function DELETE() {
  return NextResponse.json({
    success: false,
    error: 'Aucun renouvellement automatique à annuler. L’accès prend fin à la date indiquée dans votre abonnement.',
  }, { status: 409 })
}
