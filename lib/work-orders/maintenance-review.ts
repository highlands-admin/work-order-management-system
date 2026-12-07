import type { SupabaseClient } from '@supabase/supabase-js'

import type { WorkOrderCategory, WorkOrderStatus } from '@/lib/schemas/work-order'

// Maintenance work orders are closed by the community's reviewer (its
// Executive Director, or a backup) after maintenance marks them Completed.
// The database enforces this in enforce_maintenance_review; these helpers
// mirror the same rule so the app only offers "Closed" to people who may use it.

export type ReviewerRow = {
  property: string
  reviewer_id: string
  backup_id: string | null
}

// Everything needed to decide, per work order, whether the signed-in user may
// close it. Plain data so it can be passed to client components.
export type MaintenanceClosePolicy = {
  userId: string
  isOwner: boolean
  isAdmin: boolean
  // Communities the user reviews, as reviewer or backup.
  reviewProperties: string[]
  // Communities that have a reviewer set. Others keep the old rule.
  configuredProperties: string[]
}

export async function getMaintenanceReviewers(
  supabase: SupabaseClient
): Promise<ReviewerRow[]> {
  const { data, error } = await supabase
    .from('maintenance_reviewers')
    .select('property, reviewer_id, backup_id')
  if (error) {
    console.error('maintenance_reviewers lookup failed', error)
    return []
  }
  return (data ?? []) as ReviewerRow[]
}

export async function getMaintenanceClosePolicy(
  supabase: SupabaseClient,
  userId: string,
  role: string | undefined
): Promise<MaintenanceClosePolicy> {
  const [reviewers, owner] = await Promise.all([
    getMaintenanceReviewers(supabase),
    supabase.rpc('is_org_owner'),
  ])
  return closePolicyFrom(reviewers, userId, role, owner.data === true)
}

export function closePolicyFrom(
  reviewers: ReviewerRow[],
  userId: string,
  role: string | undefined,
  isOwner: boolean
): MaintenanceClosePolicy {
  return {
    userId,
    isOwner,
    isAdmin: role === 'administrator',
    reviewProperties: reviewers
      .filter((r) => r.reviewer_id === userId || r.backup_id === userId)
      .map((r) => r.property),
    configuredProperties: reviewers.map((r) => r.property),
  }
}

type ClosableWorkOrder = {
  category: WorkOrderCategory | string
  property: string | null
  status: WorkOrderStatus
  // Set when the work order reached Completed under the review rule. A
  // Completed work order without it predates the rule and closes the old way.
  review_requested_at?: string | null
}

function isLegacyCompleted(workOrder: ClosableWorkOrder): boolean {
  return workOrder.status === 'done' && workOrder.review_requested_at === null
}

// Whether the maintenance review rule decides who closes this work order.
export function isUnderMaintenanceReview(
  policy: MaintenanceClosePolicy,
  workOrder: Pick<ClosableWorkOrder, 'category' | 'property'>
): boolean {
  return (
    workOrder.category === 'maintenance' &&
    !!workOrder.property &&
    policy.configuredProperties.includes(workOrder.property)
  )
}

// Whether the user may move this work order to Closed. Non-maintenance work
// orders return true here and keep their existing permission checks.
export function canCloseWorkOrder(
  policy: MaintenanceClosePolicy,
  workOrder: ClosableWorkOrder
): boolean {
  if (workOrder.category !== 'maintenance') return true
  if (policy.isOwner) return true
  if (isLegacyCompleted(workOrder)) return true
  if (!isUnderMaintenanceReview(policy, workOrder)) return policy.isAdmin
  return (
    policy.reviewProperties.includes(workOrder.property ?? '') &&
    workOrder.status === 'done'
  )
}

// Whether the user is the reviewer (or backup) for this work order's community.
export function canReviewWorkOrder(
  policy: MaintenanceClosePolicy,
  workOrder: Pick<ClosableWorkOrder, 'category' | 'property'>
): boolean {
  return (
    workOrder.category === 'maintenance' &&
    !!workOrder.property &&
    policy.reviewProperties.includes(workOrder.property)
  )
}

// How the Close step should behave for this user and work order:
// - 'normal': the existing close dialog, including the "Validated by" picker.
// - 'self': the user closes as the reviewer, recorded as "Validated by".
// - 'blocked': the user cannot close it.
export type CloseMode = 'normal' | 'self' | 'blocked'

export function closeModeFor(
  policy: MaintenanceClosePolicy,
  workOrder: ClosableWorkOrder
): CloseMode {
  if (!canCloseWorkOrder(policy, workOrder)) return 'blocked'
  if (workOrder.category !== 'maintenance') return 'normal'
  if (!policy.isOwner && isLegacyCompleted(workOrder)) return 'normal'
  // Owners and reviewers are recorded as the validator by the database.
  if (policy.isOwner || isUnderMaintenanceReview(policy, workOrder)) return 'self'
  return 'normal'
}

export const MAINTENANCE_CLOSE_BLOCKED_MESSAGE =
  'Maintenance work orders are closed by the community’s Executive Director. Mark it Completed and it will be sent for review.'
