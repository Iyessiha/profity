import { NextRequest, NextResponse } from 'next/server'
import { createClient }              from '@supabase/supabase-js'
import { getBasicPrompt, getAdvancedPrompt, getElitePrompt, getScalpPrompt } from '@/lib/prompts'
import { parseClaudeJSON, validateChartSignal } from '@/lib/parser'
import { saveChartAnalysis }         from '@/lib/supabase'
import { rateLimit }                 from '@/lib/rate-limit'
import type { ApiResponse } from '@/types'

export const dynamic = 'force-dynamic'

const MAX_SIZE_MB = 4.5

export async function POST(req: NextRequest) {
  const authHeader = req.headers.get('Authorization')
  if (!authHeader?.startsWith('Bearer '))
    return NextResponse.json<ApiResponse<null>>({ success:false, error:'Non authentifié', code:'UNAUTHORIZED' }, { status:401 })

  const token = authHeader.replace('Bearer ', '')
  const anon  = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://placeholder.supabase.co', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? 'placeholder-anon-key')
  const { data:{ user }, error:authErr } = await anon.auth.getUser(token)
  if (authErr || !user)
    return NextResponse.json<ApiResponse<null>>({ success:false, error:'Token invalide', code:'UNAUTHORIZED' }, { status:401 })

  // Rate limiting : max 10 analyses/min par utilisateur
  const rl = rateLimit(`analyze:${user.id}`, { limit:10, window:60 })
  if (!rl.ok) {
    return NextResponse.json({ success:false, error:'Trop de requêtes. Attendez 1 minute.', code:'RATE_LIMITED' }, { status:429 })
  }

  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://placeholder.supabase.co',
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? 'placeholder-svc-key',
    { auth:{ autoRefreshToken:false, persistSession:false } }
  )

  // Réserver atomiquement un crédit et appliquer le plafond Free de 3/jour.
  const { data: reservationId, error: creditErr } = await admin.rpc('reserve_analysis_credit', {
    for_user: user.id,
  })
  if (creditErr || !reservationId) {
    const { data: wallet } = await admin.from('credit_wallets').select('balance').eq('user_id', user.id).single()
    return NextResponse.json<ApiResponse<null>>({
      success: false,
      error: (wallet?.balance ?? 0) <= 0
        ? 'Crédits épuisés — rechargez pour continuer.'
        : 'Limite de 3 analyses par jour atteinte pour le plan Free.',
      code: 'QUOTA_EXCEEDED',
      data: { balance: wallet?.balance ?? 0 } as never,
    }, { status: 429 })
  }
  const refundReservation = () => admin.rpc('refund_analysis_reservation', {
    reservation_id: reservationId,
  })

  // Les droits sont calculés depuis les abonnements canonique, jamais depuis
  // des champs de plan du profil qui ne font pas partie du schéma.
  const [{ data: profile }, { data: tierData }, { data: preferences }] = await Promise.all([
    admin.from('profiles').select('is_admin').eq('id', user.id).single(),
    admin.rpc('current_tier', { for_user: user.id }),
    admin.from('user_preferences').select('locale').eq('user_id', user.id).single(),
  ])
  const plan = profile?.is_admin ? 'elite' : (tierData as string | null) ?? 'free'
  const locale = preferences?.locale === 'en' ? 'en' : 'fr'
  const tier: 'basic' | 'advanced' | 'elite' = plan === 'elite' ? 'elite' : plan === 'pro' ? 'advanced' : 'basic'

  // ── Mode (swing / scalp) ────────────────────────────────
  let analysisMode: 'swing' | 'scalp' = 'swing'
  let derivSymbol: string | null = null
  // Peek le body pour lire le mode avant de lire l'image en FormData
  const contentTypeHdr = req.headers.get('content-type') ?? ''
  if (contentTypeHdr.includes('application/json')) {
    try {
      const bodyClone = await req.clone().json()
      if (bodyClone.mode === 'scalp') analysisMode = 'scalp'
      // Injecté dans le prompt : n'accepter qu'un identifiant de symbole (anti prompt-injection)
      if (bodyClone.derivSymbol && /^[A-Za-z0-9_]{1,20}$/.test(String(bodyClone.derivSymbol))) derivSymbol = String(bodyClone.derivSymbol)
    } catch {}
  }

  // ── Lire l'image ──────────────────────────────────────────
  let imageBase64: string, mimeType: string
  try {
    const ct = req.headers.get('content-type') ?? ''
    if (ct.includes('application/json')) {
      const body = await req.json()
      mimeType    = typeof body.mediaType === 'string' ? body.mediaType : 'image/jpeg'
      imageBase64 = typeof body.image === 'string' ? body.image : ''
    } else {
      const fd   = await req.formData()
      const file = fd.get('image') as File | null
      if (!file) throw new Error('no file')
      mimeType    = file.type
      const buf   = await file.arrayBuffer()
      imageBase64 = Buffer.from(buf).toString('base64')
    }
    if (!imageBase64) throw new Error('no image data')
    const approxMB = (imageBase64.length * 0.75) / (1024*1024)
    if (approxMB > MAX_SIZE_MB) throw new Error(`Image trop lourde (max ${MAX_SIZE_MB}MB)`)
    mimeType = (['image/jpeg','image/png','image/webp','image/gif'].includes(mimeType.split(';')[0])
      ? mimeType.split(';')[0] : 'image/jpeg')
  } catch (e) {
    // Rembourser le crédit si erreur lecture
    await refundReservation()
    return NextResponse.json<ApiResponse<null>>({ success:false, error:'Impossible de lire le fichier — JPG, PNG ou WEBP requis', code:'INVALID_IMAGE' }, { status:400 })
  }

  // ── Appel Claude ──────────────────────────────────────────
  let rawText: string
  let cdUsage: unknown
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type':'application/json', 'x-api-key':process.env.ANTHROPIC_API_KEY!, 'anthropic-version':'2023-06-01' },
      body: JSON.stringify({
        model:      'claude-sonnet-4-6',
        system:     analysisMode === 'scalp'
                          ? (tier === 'basic' ? getScalpPrompt(locale) : getScalpPrompt(locale))
                          : tier === 'elite' ? getElitePrompt(locale)
                          : tier === 'advanced' ? getAdvancedPrompt(locale)
                          : getBasicPrompt(locale),
        max_tokens: tier === 'elite' ? 1500 : tier === 'advanced' ? 1200 : 600,
        messages: [{
          role:'user',
          content:[
            { type:'image', source:{ type:'base64', media_type:mimeType, data:imageBase64 } },
            { type:'text',  text: locale==='fr'
              ? `MODE : ${analysisMode === 'scalp'
                  ? 'SCALP ⚡ — Timeframes courts attendus (M1/M5/M15/M30). Analyse la micro-structure.'
                  : 'SWING/DAY 📈 — Timeframes moyens/longs attendus (H1/H4/D1). Analyse la structure principale.'
                }
${derivSymbol ? `
ACTIF CONNU : "${derivSymbol}" (Deriv). Écris EXACTEMENT "${derivSymbol}" dans le champ "pair" — pas de description entre parenthèses.` : ''}
Analyse ce chart. LIS le timeframe visible (coin sup. gauche ou titre), la paire exacte, et les PRIX sur l'axe Y droit. Les prix du signal DOIVENT correspondre aux valeurs visibles sur le chart. JSON uniquement.`
              : `MODE: ${analysisMode === 'scalp'
                  ? 'SCALP ⚡ — Short timeframes expected (M1/M5/M15/M30). Analyze micro-structure.'
                  : 'SWING/DAY 📈 — Medium/long timeframes expected (H1/H4/D1). Analyze main structure.'
                }

Analyze this chart. READ the visible timeframe (top-left corner or title), exact pair name, and PRICES from the Y-axis (right side). Signal prices MUST match visible values. JSON only.` },
          ],
        }],
      }),
    })
    if (!res.ok) {
      const err = await res.text()
      console.error('[Claude]', err)
      await refundReservation()
      return NextResponse.json<ApiResponse<null>>({ success:false, error:'Erreur IA — réessayez', code:'AI_ERROR' }, { status:502 })
    }
    const cd = await res.json()
    cdUsage = cd.usage
    rawText  = cd.content?.[0]?.text ?? ''

    // La consommation et le coût seront enregistrés avec le signal ci-dessous.
  } catch {
    await refundReservation()
    return NextResponse.json<ApiResponse<null>>({ success:false, error:'Connexion IA impossible', code:'AI_ERROR' }, { status:502 })
  }

  // ── Parser le signal ──────────────────────────────────────
  const parsed = parseClaudeJSON(rawText)
  if (!parsed || parsed['error']) {
    await refundReservation()
    return NextResponse.json<ApiResponse<null>>({ success:false, error:parsed?.['error'] as string ?? 'Image non reconnue comme chart.', code:'INVALID_IMAGE' }, { status:422 })
  }

  const signal = validateChartSignal(parsed)
  if (!signal) {
    await refundReservation()
    return NextResponse.json<ApiResponse<null>>({ success:false, error:'Signal incomplet', code:'AI_ERROR' }, { status:422 })
  }

  const saved = await saveChartAnalysis({
    userId:             user.id,
    pair:               signal.pair,
    timeframe:          signal.timeframe,
    direction:          signal.direction,
    entry:              signal.entry,
    stopLoss:           signal.stop_loss,
    tp1:                signal.tp1,
    tp2:                signal.tp2,
    tp3:                signal.tp3,
    rrRatio:            signal.rr_ratio,
    conclusion:         signal.conclusion,
    rawAnalysis:        signal.raw_analysis ?? '',
    locale,
    marketState:        signal.market_state,
    confidence:         signal.confidence,
    smcAnalysis:        signal.smc_analysis,
    confluenceFactors:  signal.confluence_factors,
    orderType:          signal.order_type,
    trend:              signal.trend,
    orderBlock:         signal.order_block ?? null,
    fvg:                signal.fvg ?? null,
    bosLevel:           signal.bos_level,
    chochLevel:         signal.choch_level,
    liquidityHigh:      signal.liquidity_high,
    liquidityLow:       signal.liquidity_low,
    chartRange:         signal.chart_range ?? null,
    annotations:        signal.annotations ?? null,
  })

  if (!saved.signalId) {
    await refundReservation()
    return NextResponse.json<ApiResponse<null>>({
      success: false,
      error: 'Impossible d’enregistrer le signal',
      code: 'AI_ERROR',
    }, { status: 500 })
  }

  const usage = cdUsage as { input_tokens?: number; output_tokens?: number } | undefined
  const inputTokens = usage?.input_tokens ?? 0
  const outputTokens = usage?.output_tokens ?? 0
  const { error: usageError } = await admin.from('analysis_usage').insert({
    user_id: user.id,
    signal_id: saved.signalId,
    model: 'claude-sonnet-4-6',
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    cost_micros: Math.round(inputTokens * 3 + outputTokens * 15),
    tier_at_time: plan,
  })

  if (usageError) {
    await admin.from('signals').delete().eq('id', saved.signalId).eq('user_id', user.id)
    await refundReservation()
    return NextResponse.json<ApiResponse<null>>({ success:false, error:'Erreur d’enregistrement', code:'AI_ERROR' }, { status:500 })
  }

  const { error: completionError } = await admin.rpc('complete_analysis_reservation', {
    reservation_id: reservationId,
  })
  if (completionError) {
    await admin.from('signals').delete().eq('id', saved.signalId).eq('user_id', user.id)
    await admin.from('analysis_usage').delete().eq('signal_id', saved.signalId)
    await refundReservation()
    return NextResponse.json<ApiResponse<null>>({ success:false, error:'Erreur de finalisation', code:'AI_ERROR' }, { status:500 })
  }

  const { data: wallet } = await admin.from('credit_wallets').select('balance').eq('user_id', user.id).single()
  return NextResponse.json({ success:true, data:signal, balance:wallet?.balance ?? 0, mode:analysisMode }, { status:200 })
}

export const maxDuration = 30
