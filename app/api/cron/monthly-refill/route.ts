import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { isCronAuthorized } from '@/lib/internal-auth'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  if (!isCronAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://placeholder.supabase.co',
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? 'placeholder-svc-key',
    { auth: { autoRefreshToken: false, persistSession: false } },
  )
  const { data: granted, error } = await db.rpc('grant_monthly_subscription_credits')
  if (error) {
    console.error('[Monthly refill] Failed:', error.message)
    return NextResponse.json({ success: false, error: 'Monthly credit refill failed' }, { status: 500 })
  }

  return NextResponse.json({
    success: true,
    subscriptionsRefilled: granted ?? 0,
    timestamp: new Date().toISOString(),
  })
}
