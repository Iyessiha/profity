import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { verifyWebhookSignature, PLAN_ANNUAL_PRICES, PLAN_PRICES } from '@/lib/geniuspay'

export const dynamic = 'force-dynamic'

const admin = () => createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://placeholder.supabase.co',
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? 'placeholder-svc-key',
  { auth: { autoRefreshToken: false, persistSession: false } },
)

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function toMinorUnits(amount: number, currency: string): number {
  return currency === 'XOF' || currency === 'XAF' ? amount : Math.round(amount * 100)
}

export async function GET() {
  return NextResponse.json({ status: 'ok', endpoint: 'profityx-webhook' })
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text()
  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const timestamp = req.headers.get('x-geniuspay-timestamp') ?? req.headers.get('x-webhook-timestamp') ?? ''
  const signature = req.headers.get('x-geniuspay-signature') ?? req.headers.get('x-webhook-signature') ?? ''
  const secret = process.env.GENIUSPAY_SECRET ?? process.env.GENIUSPAY_WEBHOOK_SECRET ?? ''
  const timestampNumber = Number(timestamp)
  const timestampSeconds = Number.isFinite(timestampNumber)
    ? (timestampNumber > 1e12 ? timestampNumber / 1000 : timestampNumber)
    : Date.parse(timestamp) / 1000
  const timestampValid = Number.isFinite(timestampSeconds)
    && Math.abs(Date.now() / 1000 - timestampSeconds) <= 600

  if (!secret || !signature || !timestamp || !timestampValid
      || !verifyWebhookSignature(rawBody, signature, timestamp, secret)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  const db = admin()
  const data = asRecord(payload.data ?? payload)
  const meta = asRecord(data.metadata ?? payload.metadata)
  const event = String(payload.event ?? payload.type ?? payload.eventType ?? 'unknown')
  const status = String(data.status ?? payload.status ?? '').toLowerCase()
  const providerRef = String(data.reference ?? data.transaction_id ?? data.id ?? payload.reference ?? '')
  if (!providerRef) return NextResponse.json({ error: 'Missing payment reference' }, { status: 400 })
  const eventIdentity = String(
    data.event_id ?? payload.event_id ?? data.webhook_id ?? `${providerRef}:${event}:${status}`,
  )

  const { error: eventError } = await db.from('webhook_events').insert({
    provider: 'geniuspay',
    external_id: eventIdentity,
    event_type: event,
    payload,
    signature_ok: true,
  })
  if (eventError?.code === '23505') {
    const { data: existing } = await db.from('webhook_events')
      .select('processed_at').eq('provider', 'geniuspay').eq('external_id', eventIdentity).single()
    if (existing?.processed_at) {
      return NextResponse.json({ received: true, action: 'already_processed' })
    }
  } else if (eventError) {
    console.error('[Webhook] Could not record event:', eventError.message)
    return NextResponse.json({ error: 'Unable to record event' }, { status: 500 })
  }

  const successful = ['completed', 'success', 'paid'].includes(status)
    || ['payment.success', 'payment.completed', 'payment.paid'].includes(event.toLowerCase())
  if (!successful) {
    await db.from('webhook_events').update({ processed_at: new Date().toISOString() })
      .eq('provider', 'geniuspay').eq('external_id', eventIdentity)
    return NextResponse.json({ received: true, action: 'ignored', status })
  }

  const checkoutIntentIdFromMeta = String(meta.checkout_intent_id ?? '')
  let intentQuery = db.from('checkout_intents')
    .select('id,user_id,tier,billing_cycle,currency,amount_minor,provider_ref')
  if (checkoutIntentIdFromMeta) {
    intentQuery = intentQuery.eq('id', checkoutIntentIdFromMeta)
  } else {
    intentQuery = intentQuery.eq('provider_ref', providerRef)
  }
  const { data: checkoutIntent } = await intentQuery.maybeSingle()
  const metadataUserId = String(meta.user_id ?? meta.userId ?? '')
  const metadataPlan = String(meta.plan_key ?? meta.planKey ?? meta.plan ?? '').toLowerCase()
  const userId = checkoutIntent?.user_id ?? ''
  const planKey = checkoutIntent?.tier ?? ''
  const billingCycle = checkoutIntent?.billing_cycle === 'annual' ? 'annual' : 'monthly'
  const currency = String(data.currency ?? checkoutIntent?.currency ?? '').toUpperCase()
  const amount = Number(data.amount ?? data.amount_xof ?? payload.amount ?? 0)
  const checkoutIntentId = checkoutIntent?.id ?? ''

  if (!checkoutIntent || checkoutIntent.provider_ref !== providerRef
      || !userId || !['pro', 'elite'].includes(planKey)
      || (metadataUserId && metadataUserId !== userId)
      || (metadataPlan && metadataPlan !== planKey)) {
    await db.from('webhook_events').update({ error: 'Checkout intent or payment metadata mismatch' })
      .eq('provider', 'geniuspay').eq('external_id', eventIdentity)
    return NextResponse.json({ error: 'Invalid checkout intent' }, { status: 400 })
  }

  const priceTable = billingCycle === 'annual' ? PLAN_ANNUAL_PRICES : PLAN_PRICES
  const expectedAmount = priceTable[currency]?.[planKey]
  const expectedMinor = expectedAmount === undefined ? null : toMinorUnits(expectedAmount, currency)
  if (!expectedAmount || !Number.isFinite(amount) || amount !== expectedAmount
      || Number(checkoutIntent.amount_minor) !== expectedMinor) {
    await db.from('webhook_events').update({ error: `Unexpected amount/currency: ${amount} ${currency}` })
      .eq('provider', 'geniuspay').eq('external_id', eventIdentity)
    return NextResponse.json({ error: 'Unexpected payment amount' }, { status: 400 })
  }

  const { data: result, error: processError } = await db.rpc('process_subscription_payment', {
    p_user_id: userId,
    p_tier: planKey,
    p_amount_minor: toMinorUnits(amount, currency),
    p_currency: currency,
    p_provider_ref: providerRef,
    p_billing_cycle: billingCycle,
    p_method_label: String(data.payment_method ?? 'GeniusPay'),
    p_checkout_intent_id: checkoutIntentId || null,
  })

  if (processError) {
    console.error('[Webhook] Payment processing failed:', processError.message)
    await db.from('webhook_events').update({ error: processError.message })
      .eq('provider', 'geniuspay').eq('external_id', eventIdentity)
    return NextResponse.json({ error: 'Payment processing failed' }, { status: 500 })
  }

  await db.from('webhook_events').update({ processed_at: new Date().toISOString(), error: null })
    .eq('provider', 'geniuspay').eq('external_id', eventIdentity)

  const outcome = asRecord(result)
  if (outcome.duplicate) return NextResponse.json({ received: true, action: 'already_processed' })
  return NextResponse.json({
    received: true,
    action: 'subscription_activated',
    plan: planKey,
    billingCycle,
    credits: outcome.credits,
  })
}
