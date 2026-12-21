// Keep the historically configured GeniusPay webhook URL on the canonical
// idempotent subscription/credit implementation.
import {
  GET as paymentWebhookGet,
  POST as paymentWebhookPost,
} from '@/app/api/payment/webhook/route'

export const dynamic = 'force-dynamic'
export const GET = paymentWebhookGet
export const POST = paymentWebhookPost
