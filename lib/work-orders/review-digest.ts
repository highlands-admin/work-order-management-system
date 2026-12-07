import type { SupabaseClient } from '@supabase/supabase-js'

import {
  sendReviewDigestEmail,
  type DigestItem,
} from '@/lib/email/send-maintenance-review'

type PendingRow = {
  work_order_id: string
  work_order_code: string
  title: string
  property: string | null
  property_name: string | null
  unit_number: string | null
  is_recurring: boolean
  review_requested_at: string
  reviewer_email: string | null
  reviewer_first_name: string | null
  backup_email: string | null
  backup_first_name: string | null
}

const DAY_MS = 24 * 60 * 60 * 1000
// Backups hear about work that has waited longer than this.
const BACKUP_AFTER_DAYS = 2

type Bucket = { firstName: string | null; asBackup: boolean; items: DigestItem[] }

// The daily summary for maintenance reviewers, run by the daily cron job with
// the service role. Each reviewer gets one email listing everything waiting for
// them (recurring jobs are only ever announced here). Each backup gets one
// email listing what has waited more than two days in their communities.
export async function sendMaintenanceReviewDigests(
  supabase: SupabaseClient
): Promise<{ digests: number; failed: number; error?: string }> {
  const { data, error } = await supabase.rpc('maintenance_reviews_pending')
  if (error) return { digests: 0, failed: 0, error: error.message }

  const now = Date.now()
  const buckets = new Map<string, Bucket>()
  const add = (
    email: string | null,
    firstName: string | null,
    asBackup: boolean,
    item: DigestItem
  ) => {
    if (!email) return
    const key = `${asBackup ? 'b' : 'r'}:${email.toLowerCase()}`
    const bucket = buckets.get(key) ?? { firstName, asBackup, items: [] }
    bucket.items.push(item)
    buckets.set(key, bucket)
  }

  for (const row of (data ?? []) as PendingRow[]) {
    const waitingDays = Math.floor(
      (now - new Date(row.review_requested_at).getTime()) / DAY_MS
    )
    const item: DigestItem = {
      id: row.work_order_id,
      code: row.work_order_code,
      title: row.title,
      propertyName: row.property_name ?? row.property,
      unitNumber: row.unit_number,
      isRecurring: row.is_recurring,
      waitingDays,
    }
    add(row.reviewer_email, row.reviewer_first_name, false, item)
    if (waitingDays >= BACKUP_AFTER_DAYS) {
      add(row.backup_email, row.backup_first_name, true, item)
    }
  }

  let digests = 0
  let failed = 0
  for (const [key, bucket] of buckets) {
    const result = await sendReviewDigestEmail({
      to: key.slice(2),
      firstName: bucket.firstName,
      asBackup: bucket.asBackup,
      items: bucket.items,
    })
    if (result.error) {
      failed += 1
      console.error('Review digest send failed', { to: key, error: result.error })
    } else {
      digests += 1
    }
  }
  return { digests, failed }
}
