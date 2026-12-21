import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { createClient } from '@supabase/supabase-js'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req)
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status })

  const { signal_id, result } = await req.json().catch(() => ({}))
  if (typeof signal_id !== 'string' || !['WIN', 'LOSS', 'win', 'loss'].includes(result)) {
    return NextResponse.json({ error: 'signal_id et result (WIN|LOSS) requis' }, { status: 400 })
  }

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://placeholder.supabase.co',
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? 'placeholder-svc-key',
    { auth: { autoRefreshToken: false, persistSession: false } },
  )
  const outcome = String(result).toLowerCase() === 'win' ? 'tp1' : 'stopped'
  const { data: before, error: readError } = await db.from('signals')
    .select('user_id,outcome').eq('id', signal_id).single()
  if (readError || !before) return NextResponse.json({ error: 'Signal introuvable' }, { status: 404 })
  if (before.outcome !== 'pending') {
    return NextResponse.json({ error: 'Le résultat de ce signal est déjà définitif' }, { status: 409 })
  }

  const { error: updateError } = await db.from('signals').update({
    outcome,
    resolved_at: new Date().toISOString(),
  }).eq('id', signal_id).eq('outcome', 'pending')
  if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 })

  if (outcome === 'tp1') {
    const { error: bonusError } = await db.from('credit_ledger').insert({
      user_id: before.user_id,
      amount: 1,
      reason: 'verified_win_bonus',
      actor_id: auth.user.id,
    })
    if (bonusError) console.error('[Admin rate] Could not grant win bonus:', bonusError.message)
  }
  return NextResponse.json({ success: true, outcome })
}
