// ============================================================
// PROFITYX — Client Supabase (server-side)
// ============================================================
import { createClient, SupabaseClient } from '@supabase/supabase-js'

const supabaseUrl  = process.env.NEXT_PUBLIC_SUPABASE_URL  || 'https://placeholder.supabase.co'
const anonKey      = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder-anon-key'

// Client public (côté client — respecte le RLS)
export const supabasePublic = createClient(supabaseUrl, anonKey)

// Client admin LAZY (server uniquement — bypasse le RLS)
// Initialisé seulement quand utilisé, pour ne pas planter le client si la clé manque
let _admin: SupabaseClient | null = null
function getAdmin(): SupabaseClient {
  if (!_admin) {
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
    _admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    })
  }
  return _admin
}

// Proxy pour garder la compatibilité `supabaseAdmin.from(...)`
export const supabaseAdmin = new Proxy({} as SupabaseClient, {
  get(_target, prop) {
    const client = getAdmin()
    const value = (client as any)[prop]
    return typeof value === 'function' ? value.bind(client) : value
  }
})

// ============================================================
// Réserver puis finaliser une analyse via le ledger canonique.
// ============================================================
export async function checkAndConsumeAnalysisQuota(userId: string): Promise<boolean> {
  const { data: reservationId, error } = await supabaseAdmin.rpc(
    'reserve_analysis_credit',
    { for_user: userId },
  )
  if (error || !reservationId) {
    if (error) console.error('[Quota] Erreur réservation analyse:', error.message)
    return false
  }

  const { data: completed, error: completeError } = await supabaseAdmin.rpc(
    'complete_analysis_reservation',
    { reservation_id: reservationId },
  )
  if (completeError || completed !== true) {
    await supabaseAdmin.rpc('refund_analysis_reservation', {
      reservation_id: reservationId,
    })
    return false
  }
  return true
}

// ============================================================
// Vérifier et consommer un quota news
// Les admins, Pro et Elite ont un accès illimité aux signaux news
// ============================================================
export async function checkAndConsumeNewsQuota(userId: string): Promise<boolean> {
  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('is_admin, user_plan')
    .eq('id', userId)
    .single()

  if (profile?.is_admin || profile?.user_plan === 'pro' || profile?.user_plan === 'elite') {
    return true // accès illimité
  }

  const { data, error } = await supabaseAdmin
    .rpc('use_news_quota', { p_user_id: userId })

  if (error) {
    console.error('[Quota] Erreur vérification news:', error)
    return false
  }
  return data === true
}

// ============================================================
// Récupérer le profil utilisateur
// ============================================================
export async function getProfile(userId: string) {
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single()

  if (error) return null
  return data
}

// ============================================================
// Sauvegarder une analyse de chart
// ============================================================
export async function saveChartAnalysis(params: {
  userId: string
  imageUrl?: string
  pair?: string
  timeframe?: string
  direction: string
  entry: number
  stopLoss: number
  tp1: number
  tp2?: number | null
  tp3?: number | null
  rrRatio: number
  conclusion: string
  rawAnalysis: string
  locale: string
  marketState?: string | null
  confidence?: string | null
  smcAnalysis?: string | null
  confluenceFactors?: string[] | null
  orderType?: string | null
  trend?: string | null
  orderBlock?: object | null
  fvg?: object | null
  bosLevel?: number | null
  chochLevel?: number | null
  liquidityHigh?: number | null
  liquidityLow?: number | null
  chartRange?: { high: number; low: number } | null
  annotations?: object[] | null
}): Promise<{ signalId: string | null; error?: string }> {
  const direction = params.direction === 'NEUTRE' || params.direction === 'NEUTRAL'
    ? 'NEUTRAL'
    : params.direction === 'SHORT' ? 'SHORT' : 'LONG'
  const orderTypes = ['BUY_LIMIT', 'SELL_LIMIT', 'BUY_STOP', 'SELL_STOP', 'MARKET_BUY', 'MARKET_SELL', 'WAIT']
  const fallbackOrder = direction === 'SHORT' ? 'MARKET_SELL' : direction === 'NEUTRAL' ? 'WAIT' : 'MARKET_BUY'
  const orderType = params.orderType && orderTypes.includes(params.orderType.toUpperCase())
    ? params.orderType.toUpperCase()
    : fallbackOrder
  const symbol = (params.pair ?? 'UNKNOWN').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12)
  const timeframe = (params.timeframe ?? '').toUpperCase()
  const supportedTimeframes = ['M1','M2','M3','M4','M5','M6','M10','M12','M15','M20','M30','H1','H2','H3','H4','H6','H8','H12','D1','D2','D3','W1','MN1']
  if (!symbol || !supportedTimeframes.includes(timeframe)) {
    return { signalId: null, error: 'Symbole ou timeframe non pris en charge' }
  }

  const takeProfits = [params.tp1, params.tp2, params.tp3].filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0,
  )
  const confidence = ['HIGH', 'MEDIUM', 'LOW'].includes((params.confidence ?? '').toUpperCase())
    ? params.confidence!.toUpperCase()
    : null
  const trend = ['BULLISH', 'BEARISH', 'RANGING'].includes((params.trend ?? '').toUpperCase())
    ? params.trend!.toUpperCase()
    : null
  const structure = {
    ...(params.orderBlock ? { order_block: params.orderBlock } : {}),
    ...(params.fvg ? { fair_value_gap: params.fvg } : {}),
    ...(params.bosLevel ? { bos_level: params.bosLevel } : {}),
    ...(params.chochLevel ? { choch_level: params.chochLevel } : {}),
    ...(params.liquidityHigh ? { liquidity_high: params.liquidityHigh } : {}),
    ...(params.liquidityLow ? { liquidity_low: params.liquidityLow } : {}),
    ...(params.chartRange ? { chart_range: params.chartRange } : {}),
    ...(params.annotations?.length ? { annotations: params.annotations } : {}),
  }

  const { data, error } = await supabaseAdmin
    .from('signals')
    .insert({
      user_id: params.userId,
      symbol,
      timeframe,
      direction,
      order_type: orderType,
      entry: params.entry,
      stop_loss: params.stopLoss,
      take_profits: takeProfits,
      reward_risk: params.rrRatio,
      conclusion: params.conclusion,
      confidence,
      trend,
      confluences: params.confluenceFactors ?? null,
      reasoning: [params.smcAnalysis, params.rawAnalysis].filter(Boolean).join('\n\n') || null,
      structure,
    })
    .select('id')
    .single()

  if (error) {
    console.error('[DB] Erreur sauvegarde signal:', error.message)
    return { signalId: null, error: error.message }
  }
  return { signalId: data.id }
}

// ============================================================
// Sauvegarder un signal news
// ============================================================
export async function saveNewsSignal(params: {
  userId:         string
  eventTitle:     string
  country:        string
  impact:         string
  actual:         string
  forecast:       string
  previous:       string
  direction:      string
  pairCible:      string
  entry:          number
  stopLoss:       number
  tp1:            number
  tp2?:           number | null
  tp3?:           number | null
  rrRatio:        number
  interpretation: string
  rawSignal:      string
  locale:         string
}) {
  const { error } = await supabaseAdmin
    .from('news_signals')
    .insert({
      user_id:        params.userId,
      event_title:    params.eventTitle,
      country:        params.country,
      impact:         params.impact,
      actual:         params.actual,
      forecast:       params.forecast,
      previous:       params.previous,
      direction:      params.direction,
      pair_cible:     params.pairCible,
      entry:          params.entry,
      stop_loss:      params.stopLoss,
      tp1:            params.tp1,
      tp2:            params.tp2 ?? null,
      tp3:            params.tp3 ?? null,
      rr_ratio:       params.rrRatio,
      interpretation: params.interpretation,
      raw_signal:     params.rawSignal,
      locale:         params.locale,
    })

  if (error) console.error('[DB] Erreur sauvegarde news signal:', error)
  return !error
}
