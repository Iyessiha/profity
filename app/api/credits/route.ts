// ============================================================
// PROFITYX — /api/credits  (GET balance + historique)
//                          (POST achat pack)
// ============================================================
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

export const dynamic = 'force-dynamic'

const sb = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://placeholder.supabase.co',
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? 'placeholder-svc-key',
  { auth: { autoRefreshToken: false, persistSession: false } }
)

async function getUser(req: NextRequest) {
  const token = req.headers.get('Authorization')?.replace('Bearer ', '')
  if (!token) return null
  const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://placeholder.supabase.co', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? 'placeholder-anon-key')
  const { data: { user } } = await anon.auth.getUser(token)
  return user
}

// GET — solde + historique + packs disponibles
export async function GET(req: NextRequest) {
  const user = await getUser(req)
  if (!user) return NextResponse.json({ success: false, error: 'Non authentifié' }, { status: 401 })

  const admin = sb()

  const [{ data: wallet }, { data: txs }, { data: packs }] = await Promise.all([
    admin.from('credit_wallets').select('balance,total_earned,total_spent').eq('user_id', user.id).maybeSingle(),
    admin.from('credit_ledger').select('id,amount,reason,created_at').eq('user_id', user.id).order('created_at', { ascending: false }).limit(20),
    admin.from('credit_packs').select('id,code,label,credits,amount_minor,currency').eq('active', true).order('amount_minor'),
  ])

  return NextResponse.json({
    success: true,
    balance: wallet?.balance ?? 0,
    earned: wallet?.total_earned ?? 0,
    spent: wallet?.total_spent ?? 0,
    transactions: txs ?? [],
    packs: packs ?? [],
  })
}

// POST — les packs sont temporairement désactivés : aucun paiement ne doit
// être accepté tant que le crédit automatique du pack n'est pas disponible.
export async function POST() {
  return NextResponse.json({
    success: false,
    error: 'Les packs de crédits ne sont pas disponibles pour le moment.',
  }, { status: 410 })
}
