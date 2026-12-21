import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { PLAN_ANNUAL_PRICES, PLAN_PRICES } from '@/lib/geniuspay'
import crypto from 'crypto'

export const dynamic = 'force-dynamic'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://placeholder.supabase.co'
const admin = createClient(
  supabaseUrl,
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? 'placeholder-svc-key',
  { auth: { autoRefreshToken: false, persistSession: false } },
)

const PLAN_LABEL: Record<'pro' | 'elite', string> = {
  pro: 'Pro',
  elite: 'Elite',
}

function minorAmount(amount: number, currency: string): number {
  return currency === 'XOF' || currency === 'XAF' ? amount : Math.round(amount * 100)
}

export async function POST(req: NextRequest) {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/, '')
  if (!token) return NextResponse.json({ success: false, error: 'Non authentifié' }, { status: 401 })

  const anon = createClient(
    supabaseUrl,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? 'placeholder-anon-key',
  )
  const { data: { user }, error: authError } = await anon.auth.getUser(token)
  if (authError || !user) {
    return NextResponse.json({ success: false, error: 'Token invalide' }, { status: 401 })
  }

  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const planKey = body.plan === 'pro' || body.plan === 'elite' ? body.plan : null
  const billingCycle = body.billingCycle === 'annual' ? 'annual' : 'monthly'
  if (!planKey) return NextResponse.json({ success: false, error: 'Plan invalide' }, { status: 400 })

  const [{ data: profile, error: profileError }, { data: preferences }, { data: currentTier }] = await Promise.all([
    admin.from('profiles').select('email,display_name,phone,public_id').eq('id', user.id).single(),
    admin.from('user_preferences').select('currency').eq('user_id', user.id).single(),
    admin.rpc('current_tier', { for_user: user.id }),
  ])
  if (profileError || !profile) {
    return NextResponse.json({ success: false, error: 'Profil introuvable' }, { status: 404 })
  }
  if (currentTier === planKey) {
    return NextResponse.json({ success: false, error: 'Vous êtes déjà sur ce plan' }, { status: 409 })
  }

  const currency = (preferences?.currency as string) || 'XOF'
  const prices = billingCycle === 'annual' ? PLAN_ANNUAL_PRICES : PLAN_PRICES
  const amount = (prices[currency] ?? prices.XOF)[planKey]
  if (!Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json({ success: false, error: 'Tarif indisponible pour cette devise' }, { status: 400 })
  }

  const reference = `PX-${user.id}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`
  const checkoutIntent = await admin.from('checkout_intents').insert({
    user_id: user.id,
    tier: planKey,
    amount_minor: minorAmount(amount, currency),
    currency,
    provider: 'geniuspay',
    billing_cycle: billingCycle,
    provider_ref: reference,
    expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  }).select('id').single()
  if (checkoutIntent.error || !checkoutIntent.data) {
    console.error('[Checkout] Could not create canonical intent:', checkoutIntent.error?.message)
    return NextResponse.json({ success: false, error: 'Impossible de préparer le paiement' }, { status: 500 })
  }

  const email = profile.email ?? user.email ?? ''
  const name = profile.display_name ?? email.split('@')[0] ?? 'Trader'
  const phone = profile.phone ?? '+2250000000000'
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'https://profity-x.com'
  const edgeUrl = `${supabaseUrl}/functions/v1/payment-proxy`
  const metadata = {
    user_id: user.id,
    plan_key: planKey,
    billing_cycle: billingCycle,
    checkout_intent_id: checkoutIntent.data.id,
    kind: 'subscription',
  }

  try {
    const response = await fetch(edgeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        planKey,
        billingCycle,
        amount,
        currency,
        metadata,
        customerName: name,
        customerEmail: email,
        customerPhone: phone,
        userId: user.id,
        transactionId: reference,
        successUrl: `${appUrl}/payment/success?plan=${planKey}`,
        errorUrl: `${appUrl}/pricing?subscription=cancelled`,
      }),
    })
    const result = await response.json()
    if (response.ok && result.success && result.redirectUrl) {
      return NextResponse.json({
        success: true,
        redirectUrl: result.redirectUrl,
        reference: result.reference ?? reference,
        billingCycle,
      })
    }
    console.error('[Checkout] Payment proxy rejected request:', result)
  } catch (error) {
    console.error('[Checkout] Payment proxy error:', error instanceof Error ? error.message : error)
  }

  const priceLabel = billingCycle === 'annual'
    ? (planKey === 'pro' ? '150 000 FCFA/an' : '300 000 FCFA/an')
    : (planKey === 'pro' ? '17 500 FCFA/mois' : '35 000 FCFA/mois')
  const message = encodeURIComponent(
    `Bonjour ProfityX 👋\n\nJe souhaite souscrire au plan ${PLAN_LABEL[planKey]} (${priceLabel}).\n\nIdentifiant : ${profile.public_id ?? user.id}\nEmail : ${email}\nRéférence : ${reference}\n\nMerci de m'envoyer les instructions de paiement.`,
  )
  return NextResponse.json({
    success: true,
    redirectUrl: `https://wa.me/+2250500446464?text=${message}`,
    fallback: true,
    reference,
  })
}
