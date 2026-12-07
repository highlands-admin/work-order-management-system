import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { getTimeZone } from '@/lib/datetime/timezone'
import { createClient } from '@/lib/supabase/server'
import {
  fetchAssignableUsers,
  formatAssigneeLabel,
} from '@/lib/work-orders/assignable-users'
import { getProperties } from '@/lib/work-orders/fetch-properties'
import { getMaintenanceReviewers } from '@/lib/work-orders/maintenance-review'
import { toPropertyLabels } from '@/lib/work-orders/properties'

import { ReviewList, type ReviewItem } from './review-list'

export const metadata: Metadata = { title: 'Waiting for My Review' }

type Row = {
  id: string
  work_order_code: string
  title: string
  property: string | null
  unit_number: string | null
  resolution: string | null
  completed_by: string | null
  review_requested_at: string | null
  updated_at: string
  recurring_work_order_id: string | null
}

// Maintenance work orders marked Completed in the communities the signed-in
// user reviews (as Executive Director or backup), oldest first.
export default async function ReviewQueuePage() {
  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as { sub?: string } | undefined
  if (!claims?.sub) redirect('/login')

  const reviewers = await getMaintenanceReviewers(supabase)
  const mine = reviewers.filter(
    (r) => r.reviewer_id === claims.sub || r.backup_id === claims.sub
  )
  const myProperties = mine.map((r) => r.property)

  const [result, users, properties, timeZone] = await Promise.all([
    myProperties.length
      ? supabase
          .from('work_orders')
          .select(
            'id, work_order_code, title, property, unit_number, resolution, completed_by, review_requested_at, updated_at, recurring_work_order_id'
          )
          .eq('category', 'maintenance')
          .eq('status', 'done')
          .in('property', myProperties)
          .not('review_requested_at', 'is', null)
          .order('review_requested_at', { ascending: true, nullsFirst: true })
          .limit(500)
          .returns<Row[]>()
      : Promise.resolve({ data: [] as Row[], error: null }),
    fetchAssignableUsers(supabase),
    getProperties(),
    getTimeZone(),
  ])

  const labels = toPropertyLabels(properties)
  const userLabel = new Map(users.map((u) => [u.user_id, formatAssigneeLabel(u)]))
  const items: ReviewItem[] = (result.data ?? []).map((r) => ({
    id: r.id,
    code: r.work_order_code,
    title: r.title,
    community: r.property ? (labels[r.property] ?? r.property) : '',
    unit: r.unit_number,
    resolution: r.resolution,
    completedBy: r.completed_by ? (userLabel.get(r.completed_by) ?? null) : null,
    waitingSince: r.review_requested_at ?? r.updated_at,
    isRecurring: !!r.recurring_work_order_id,
    asBackup: mine.some(
      (m) => m.property === r.property && m.reviewer_id !== claims.sub
    ),
  }))

  const communities = mine
    .map((m) => ({
      name: labels[m.property] ?? m.property,
      role: m.reviewer_id === claims.sub ? 'Executive Director' : 'Backup',
    }))
    .sort((a, b) => a.name.localeCompare(b.name))

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold">
          Waiting for My Review
        </h1>
        <p className="text-sm text-muted-foreground">
          Maintenance work orders marked Completed. Check each fix and state
          compliance, then close it or send it back from the work order.
        </p>
        {communities.length ? (
          <p className="text-sm text-muted-foreground">
            You review:{' '}
            {communities.map((c, i) => (
              <span key={c.name}>
                {i ? ', ' : ''}
                <span className="font-medium text-foreground">{c.name}</span>
                {c.role === 'Backup' ? ' (backup)' : ''}
              </span>
            ))}
          </p>
        ) : null}
      </div>

      {result.error ? (
        <p className="text-sm text-destructive">{result.error.message}</p>
      ) : null}

      {communities.length === 0 ? (
        <div className="rounded-xl bg-card p-6 text-sm text-muted-foreground ring-1 ring-foreground/10 shadow-md dark:shadow-none">
          You are not set up to review maintenance for any community.
        </div>
      ) : (
        <ReviewList items={items} timeZone={timeZone} />
      )}
    </div>
  )
}
