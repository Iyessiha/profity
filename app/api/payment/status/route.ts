import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/, '')
  if (!token) return NextResponse.json({ success: false, error: 'Non authentifié' }, { status: 401 })

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://placeholder.supabase.co'
  const anon = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? 'placeholder-anon-key')
  const { data: { user }, error: authError } = await anon.auth.getUser(token)
  if (authError || !user) return NextResponse.json({ success: false, error: 'Token invalide' }, { status: 401 })

  const admin = createClient(
    url,
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? 'placeholder-svc-key',
    { auth: { autoRefreshToken: false, persistSession: false } },
  )
  const [{ data: plan }, { data: usage }, { data: sub }, { data: wallet }] = await Promise.all([
    admin.rpc('current_tier', { for_user: user.id }),
    admin.rpc('analyses_used_this_month', { for_user: user.id }),
    admin.from('subscriptions')
      .select('id,tier,status,amount_minor,currency,current_period_end,cancelled_at')
      .eq('user_id', user.id)
      .in('status', ['trialing', 'active', 'past_due', 'cancelled', 'expired'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin.from('credit_wallets').select('balance').eq('user_id', user.id).maybeSingle(),
  ])

  const now = new Date()
  const resetAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString()
  const minorScale = sub?.currency === 'XOF' || sub?.currency === 'XAF' ? 1 : 100

  return NextResponse.json({
    success: true,
    data: {
      plan: plan ?? 'free',
      analyses_used: usage ?? 0,
      news_used: 0,
      credits_balance: wallet?.balance ?? 0,
      reset_at: resetAt,
      subscription: sub ? {
        status: sub.status,
        plan: sub.tier,
        amount: Number(sub.amount_minor) / minorScale,
        currency: sub.currency,
        current_period_end: sub.current_period_end,
        cancelled_at: sub.cancelled_at,
      } : null,
    },
  })
}
