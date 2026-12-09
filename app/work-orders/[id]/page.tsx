import { RiCloseCircleLine } from '@remixicon/react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import type { ReactNode } from 'react'

import { PrintButton } from '@/components/print/print-button'
import { buttonVariants } from '@/components/ui/button'
import {
  CategoryBadge,
  PriorityBadge,
  StatusBadge,
} from '@/components/work-orders/work-order-badge'
import { formatDateTime } from '@/lib/datetime/format'
import { getTimeZone } from '@/lib/datetime/timezone'
import {
  FREQUENCY_LABELS,
  REJECTABLE_MAIN_STATUSES,
  type Property,
  type RecurrenceFrequency,
  type WorkOrderCategory,
  type WorkOrderPriority,
  type WorkOrderStatus,
} from '@/lib/schemas/work-order'
import {
  itRequestTypeLabel,
  marketingAudienceLabel,
  marketingRequestTypeLabel,
  marketingSizeFormatLabel,
} from '@/lib/work-orders/labels'
import { AttachmentGallery } from '@/components/work-orders/attachment-gallery'
import { createClient } from '@/lib/supabase/server'
import { fetchWorkOrderAttachments } from '@/lib/work-orders/attachments'
import {
  fetchAssignableUsers,
  formatAssigneeLabel,
  type AssignableUser,
} from '@/lib/work-orders/assignable-users'
import { getProperties } from '@/lib/work-orders/fetch-properties'
import { marketingDetailRows } from '@/lib/work-orders/marketing-questions'
import {
  canReviewWorkOrder,
  closeModeFor,
  closePolicyFrom,
  getMaintenanceReviewers,
} from '@/lib/work-orders/maintenance-review'
import { propertyLabel, toPropertyLabels } from '@/lib/work-orders/properties'

import { NotesSection, type NoteRow } from '../notes-section'
import { ActivityFeed, type ActivityEvent } from './activity-feed'
import { ApproveButton } from './approve-button'
import { BackButton } from './back-button'
import { RejectButton } from './reject-button'
import { PriorityControl } from './priority-control'
import { ReviewPanel } from './review-panel'
import { StatusControl } from './status-control'

export const metadata: Metadata = { title: 'Work Order' }

const TRANSITION_ROLES = new Set(['technician', 'inspector'])
// Statuses that never count as overdue: closed work is done, and on_hold is a
// deliberate pause (waiting on a part, vendor, access) rather than neglect.
const OVERDUE_EXEMPT_STATUSES = new Set<WorkOrderStatus>([
  'done',
  'closed',
  'on_hold',
])

type WorkOrderRow = {
  id: string
  work_order_code: string
  title: string
  category: WorkOrderCategory
  status: WorkOrderStatus
  property: Property | null
  unit_number: string | null
  priority: WorkOrderPriority
  due_at: string | null
  description: string
  resolution: string | null
  assigned_to: string | null
  validated_by: string | null
  reviewer_id: string | null
  completed_by: string | null
  review_requested_at: string | null
  created_by: string
  updated_by: string
  reported_by_name: string | null
  reported_by_email: string | null
  reported_by_phone: string | null
  it_request_type: string | null
  marketing_request_type: string | null
  marketing_request_type_other: string | null
  marketing_event_name: string | null
  marketing_target_audience: string[] | null
  marketing_target_audience_other: string | null
  marketing_key_message: string | null
  marketing_size_format: string[] | null
  marketing_size_format_other: string | null
  marketing_details: Record<string, string | string[]> | null
  rejected_reason: string | null
  rejected_at: string | null
  rejected_by: string | null
  provider: string | null
  recurring_work_order_id: string | null
  recurring: {
    frequency: RecurrenceFrequency
    next_due_at: string | null
  } | null
  created_at: string
  updated_at: string
}

export default async function WorkOrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params

  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as
    | { sub?: string; user_role?: string }
    | undefined

  if (!claims) redirect('/login')

  const [
    { data, error },
    assignableUsers,
    { data: notesData },
    { data: activityData },
    attachments,
    reviewers,
    { data: isOwner },
  ] = await Promise.all([
    supabase
      .from('work_orders')
      .select(
        'id, work_order_code, title, category, status, property, unit_number, priority, due_at, description, resolution, assigned_to, validated_by, reviewer_id, completed_by, review_requested_at, created_by, updated_by, reported_by_name, reported_by_email, reported_by_phone, it_request_type, marketing_request_type, marketing_request_type_other, marketing_event_name, marketing_target_audience, marketing_target_audience_other, marketing_key_message, marketing_size_format, marketing_size_format_other, marketing_details, rejected_reason, rejected_at, rejected_by, provider, recurring_work_order_id, recurring:recurring_work_orders(frequency, next_due_at), created_at, updated_at'
      )
      .eq('id', id)
      .maybeSingle<WorkOrderRow>(),
    fetchAssignableUsers(supabase),
    supabase
      .from('work_order_notes')
      .select('id, body, created_by, created_at, updated_at')
      .eq('work_order_id', id)
      .order('created_at', { ascending: true })
      .returns<NoteRow[]>(),
    supabase
      .from('work_order_activity')
      .select('id, actor_id, action, details, created_at')
      .eq('work_order_id', id)
      .order('created_at', { ascending: false })
      .returns<ActivityEvent[]>(),
    fetchWorkOrderAttachments(supabase, id),
    getMaintenanceReviewers(supabase),
    supabase.rpc('is_org_owner'),
  ])

  if (error) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
        <h1 className="font-heading text-2xl font-semibold">Work Order</h1>
        <p className="text-sm text-destructive">{error.message}</p>
      </div>
    )
  }

  if (!data) notFound()

  const marketingRows = marketingDetailRows(
    data.marketing_request_type,
    data.marketing_details
  )

  const userById = new Map<string, AssignableUser>(
    assignableUsers.map((u) => [u.user_id, u])
  )
  // Plain object label map for the (client) notes section, which needs a
  // serializable prop across the Server/Client boundary.
  const userLabelById: Record<string, string> = Object.fromEntries(
    assignableUsers.map((u) => [u.user_id, formatAssigneeLabel(u)])
  )
  const role = claims.user_role
  // Requesters may only edit work orders they created or are assigned to;
  // administrators may edit any. Mirrors the RLS update policy.
  const canEdit =
    role === 'administrator' ||
    (role === 'requester' &&
      (data.created_by === claims.sub || data.assigned_to === claims.sub))
  const canTransition = role ? TRANSITION_ROLES.has(role) : false
  // Status is editable inline by the administrator, the assignee, or the
  // creator, once the work order is in the active workflow (not pending or
  // rejected, which move through the approval queue).
  const isActiveStatus =
    data.status !== 'pending' && data.status !== 'rejected'
  const canChangeStatus =
    role === 'administrator' ||
    data.created_by === claims.sub ||
    data.assigned_to === claims.sub
  const statusControlShown = canChangeStatus && isActiveStatus
  // Priority can be changed inline by administrators, on any status.
  const priorityControlShown = role === 'administrator'
  // Size the three header badges consistently so a pending work order reads the
  // same as an active one. Status is the interactive control when it can be
  // changed inline, otherwise a badge at the same prominent size.
  const prominentBadgeSize = 'h-9 px-3.5 text-sm font-semibold shadow-sm'
  const hasReporter =
    data.reported_by_name || data.reported_by_email || data.reported_by_phone
  const isRejected = data.status === 'rejected'
  // Administrators can approve a pending work order directly from the detail
  // page, mirroring the approval queue.
  const canApprove = data.status === 'pending' && role === 'administrator'
  // Administrators can also reject a work order that's already active (e.g.
  // one an admin created directly, bypassing the approval queue) -- done and
  // closed work is excluded, since rejecting finished work has no effect.
  const canReject =
    role === 'administrator' &&
    (REJECTABLE_MAIN_STATUSES as readonly WorkOrderStatus[]).includes(
      data.status
    )
  // Maintenance work orders close through the community reviewer.
  const closePolicy = closePolicyFrom(
    reviewers,
    claims.sub ?? '',
    role,
    isOwner === true
  )
  const closeMode = closeModeFor(closePolicy, data)
  const communityReviewer =
    data.category === 'maintenance'
      ? reviewers.find((r) => r.property === data.property)
      : undefined
  // Only work Completed under the review rule waits for review.
  const showReviewPanel =
    data.status === 'done' && !!communityReviewer && !!data.review_requested_at
  const isOverdue = computeIsOverdue(data.due_at, data.status)
  const timeZone = await getTimeZone()
  const propertyLabels = toPropertyLabels(await getProperties())

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      {/* Action bar. Screen only: every control in it is an action, and the
          sheet is a record of the work order rather than a way to act on it. */}
      <div className="flex items-center justify-between gap-3 print:hidden">
        <BackButton />
        <div className="flex items-center gap-2">
          <PrintButton />
          {canEdit || canTransition ? (
            <Link
              href={`/work-orders/${data.id}/edit`}
              className={buttonVariants({
                size: 'lg',
                // Demote Edit to a secondary outline when the primary Approve
                // action is alongside it, so the two don't read as twins.
                variant: canApprove ? 'outline' : 'default',
              })}
            >
              {canEdit ? 'Update' : 'Update status'}
            </Link>
          ) : null}
          {canApprove ? <ApproveButton workOrderId={data.id} /> : null}
          {canReject ? <RejectButton workOrderId={data.id} /> : null}
        </div>
      </div>

      {/* Header */}
      <header className="flex flex-col gap-3">
        <span className="text-xs font-semibold uppercase tracking-wide tabular-nums text-muted-foreground">
          {data.work_order_code}
        </span>
        <h1 className="font-heading text-2xl font-semibold leading-tight sm:text-3xl">
          {data.title}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          {statusControlShown ? (
            <StatusControl
              workOrderId={data.id}
              status={data.status}
              users={assignableUsers}
              closeMode={closeMode}
              reviewNotice={
                communityReviewer
                  ? `Once saved, it goes to ${formatUser(communityReviewer.reviewer_id, userById)} to review and close.`
                  : null
              }
              self={{
                id: claims.sub ?? '',
                label: userLabelById[claims.sub ?? ''] ?? 'you',
              }}
            />
          ) : (
            <StatusBadge
              status={data.status}
              className={prominentBadgeSize}
            />
          )}
          {priorityControlShown ? (
            <PriorityControl workOrderId={data.id} priority={data.priority} />
          ) : (
            <PriorityBadge
              priority={data.priority}
              className={prominentBadgeSize}
            />
          )}
          <CategoryBadge
            category={data.category}
            className={prominentBadgeSize}
          />
        </div>
      </header>

      {showReviewPanel && communityReviewer ? (
        <ReviewPanel
          workOrderId={data.id}
          reviewerLabel={formatUser(communityReviewer.reviewer_id, userById)}
          backupLabel={
            communityReviewer.backup_id
              ? formatUser(communityReviewer.backup_id, userById)
              : null
          }
          completedByLabel={
            data.completed_by ? formatUser(data.completed_by, userById) : null
          }
          waitingSince={
            data.review_requested_at
              ? `on ${formatDateTime(data.review_requested_at, timeZone)}`
              : null
          }
          canReview={canReviewWorkOrder(closePolicy, data)}
        />
      ) : null}

      {/* Rejection is the most important thing to see, so surface it up top. */}
      {isRejected ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-5 py-4">
          <div className="flex flex-wrap items-center gap-x-2 text-sm font-semibold text-destructive">
            <RiCloseCircleLine className="size-4 shrink-0" />
            Rejected
            {data.rejected_at ? (
              <span className="font-normal text-destructive/80">
                {formatDateTime(data.rejected_at, timeZone)}
                {data.rejected_by
                  ? ` by ${formatUser(data.rejected_by, userById)}`
                  : ''}
              </span>
            ) : null}
          </div>
          {data.rejected_reason ? (
            <p className="mt-2 whitespace-pre-line text-sm leading-6 text-foreground/90">
              {data.rejected_reason}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Main column: the narrative */}
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Section title="Description">
            <p className="whitespace-pre-line text-sm leading-6 text-foreground/90">
              {data.description}
            </p>
          </Section>

          {attachments.length > 0 ? (
            <Section title="Attachments">
              <AttachmentGallery attachments={attachments} />
            </Section>
          ) : null}

          {data.resolution ? (
            <Section title="Resolution">
              <p className="whitespace-pre-line text-sm leading-6 text-foreground/90">
                {data.resolution}
              </p>
            </Section>
          ) : null}

          {data.category === 'marketing' ? (
            <Section title="Marketing brief">
              <dl className="grid grid-cols-1 gap-x-8 gap-y-4 text-sm sm:grid-cols-2">
                <DetailItem label="Type of request">
                  {formatRequestType(
                    data.marketing_request_type,
                    data.marketing_request_type_other
                  )}
                </DetailItem>
                {/* Request types with their own question set show its answers.
                    Older work orders of those types predate the questions: an
                    event flyer shows the brief it was filed with, a business
                    card carried only its type. */}
                {marketingRows.length > 0 ? (
                  marketingRows.map((row) => (
                    <div
                      key={row.key}
                      className={row.long ? 'sm:col-span-2' : undefined}
                    >
                      <DetailItem label={row.label}>
                        <span className="whitespace-pre-line text-foreground/90">
                          {row.value}
                        </span>
                      </DetailItem>
                    </div>
                  ))
                ) : data.marketing_request_type !== 'business_card' ? (
                  <>
                    <DetailItem label="Name or title of event">
                      {data.marketing_event_name ?? <Empty />}
                    </DetailItem>
                    <DetailItem label="Target audience">
                      {formatAudience(
                        data.marketing_target_audience,
                        data.marketing_target_audience_other
                      )}
                    </DetailItem>
                    <DetailItem label="Size / format needed">
                      {formatSizeFormat(
                        data.marketing_size_format,
                        data.marketing_size_format_other
                      )}
                    </DetailItem>
                    <DetailItem label="Key message or theme">
                      {data.marketing_key_message ? (
                        <span className="whitespace-pre-line text-foreground/90">
                          {data.marketing_key_message}
                        </span>
                      ) : (
                        <Empty />
                      )}
                    </DetailItem>
                  </>
                ) : null}
              </dl>
            </Section>
          ) : null}

          <NotesSection
            workOrderId={data.id}
            notes={notesData ?? []}
            userById={userLabelById}
            currentUserId={claims.sub ?? ''}
            canModerate={role === 'administrator'}
            assigneeId={data.assigned_to}
            timeZone={timeZone}
          />

          <ActivityFeed
            events={activityData ?? []}
            userLabelById={userLabelById}
            propertyLabels={propertyLabels}
            timeZone={timeZone}
          />
        </div>

        {/* Sidebar: scannable metadata. Sticky so the short panel stays in view
            beside the long content instead of leaving a dead gap. */}
        <aside className="flex flex-col gap-6 lg:sticky lg:top-20 lg:self-start">
          <Section title="Details">
            <dl className="flex flex-col gap-4 text-sm">
              {data.category === 'it' ? (
                <DetailItem label="Type of request">
                  {formatItRequestType(data.it_request_type)}
                </DetailItem>
              ) : null}
              <DetailItem label="Facility">
                {data.property ? (
                  propertyLabel(propertyLabels, data.property)
                ) : (
                  <span className="text-muted-foreground">Not specified</span>
                )}
              </DetailItem>
              <DetailItem label="Unit">{data.unit_number ?? <Empty />}</DetailItem>
              {data.provider ? (
                <DetailItem label="Provider">{data.provider}</DetailItem>
              ) : null}
              {data.recurring ? (
                <DetailItem label="Repeats">
                  {FREQUENCY_LABELS[data.recurring.frequency]}
                  {data.recurring.next_due_at ? (
                    <span className="text-muted-foreground">
                      {' · next '}
                      {formatDateTime(data.recurring.next_due_at, timeZone)}
                    </span>
                  ) : null}
                </DetailItem>
              ) : null}
              <DetailItem label="Due">
                {data.due_at ? (
                  <span
                    className={
                      isOverdue ? 'font-medium text-destructive' : undefined
                    }
                  >
                    {formatDateTime(data.due_at, timeZone)}
                    {isOverdue ? ' · Overdue' : ''}
                  </span>
                ) : (
                  <Empty />
                )}
              </DetailItem>
              <DetailItem label="Assigned to">
                {data.assigned_to ? (
                  formatUser(data.assigned_to, userById)
                ) : (
                  <span className="text-muted-foreground">Unassigned</span>
                )}
              </DetailItem>
              {data.validated_by && data.status === 'closed' ? (
                <DetailItem label="Validated by">
                  {formatUser(data.validated_by, userById)}
                </DetailItem>
              ) : null}
            </dl>
          </Section>

          {hasReporter ? (
            <Section title="Reporter">
              <dl className="flex flex-col gap-4 text-sm">
                <DetailItem label="Name">
                  {data.reported_by_name ?? <Empty />}
                </DetailItem>
                <DetailItem label="Email">
                  {data.reported_by_email ? (
                    <a
                      href={`mailto:${data.reported_by_email}`}
                      className="break-all text-primary underline-offset-4 hover:underline"
                    >
                      {data.reported_by_email}
                    </a>
                  ) : (
                    <Empty />
                  )}
                </DetailItem>
                <DetailItem label="Phone">
                  {data.reported_by_phone ? (
                    <a
                      href={`tel:${data.reported_by_phone}`}
                      className="text-primary underline-offset-4 hover:underline"
                    >
                      {data.reported_by_phone}
                    </a>
                  ) : (
                    <Empty />
                  )}
                </DetailItem>
              </dl>
            </Section>
          ) : null}

        </aside>
      </div>
    </div>
  )
}

function Section({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <section className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10 shadow-md dark:shadow-none">
      <header className="border-b bg-muted/30 px-6 py-4">
        <h2 className="font-heading text-base font-semibold tracking-tight">
          {title}
        </h2>
      </header>
      <div className="px-6 py-6">{children}</div>
    </section>
  )
}

function DetailItem({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </dt>
      <dd className="text-foreground">{children}</dd>
    </div>
  )
}

function Empty() {
  return <span className="text-muted-foreground">—</span>
}

// The label lookups live in lib/work-orders/labels so the printable sheet
// resolves these fields the same way. Each wrapper only adds this page's empty
// marker.

function formatRequestType(
  value: string | null,
  other: string | null
): ReactNode {
  return marketingRequestTypeLabel(value, other) ?? <Empty />
}

function formatItRequestType(value: string | null): ReactNode {
  return (
    itRequestTypeLabel(value) ?? (
      <span className="text-muted-foreground">Not specified</span>
    )
  )
}

function formatSizeFormat(
  values: string[] | null,
  other: string | null
): ReactNode {
  return marketingSizeFormatLabel(values, other) ?? <Empty />
}

function formatAudience(
  values: string[] | null,
  other: string | null
): ReactNode {
  return marketingAudienceLabel(values, other) ?? <Empty />
}

function formatUser(
  userId: string,
  byId: Map<string, AssignableUser>
): string {
  const user = byId.get(userId)
  if (!user) return userId.slice(0, 8)
  return formatAssigneeLabel(user)
}

// Kept out of the component body so the date read isn't flagged as an impure
// call during render. A work order is overdue when its due date has passed and
// it isn't already done, closed, or on hold.
function computeIsOverdue(
  dueAt: string | null,
  status: WorkOrderStatus
): boolean {
  if (!dueAt || OVERDUE_EXEMPT_STATUSES.has(status)) return false
  return new Date(dueAt).getTime() < Date.now()
}
