'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

import { sendWorkOrderApprovedEmail } from '@/lib/email/send-approval-notification'
import { sendApprovalRequestEmail } from '@/lib/email/send-approval-request-notification'
import {
  sendWorkOrderAssignmentEmail,
  type AssignmentWorkOrder,
} from '@/lib/email/send-assignment-notification'
import {
  sendReviewRequestEmail,
  sendSentBackEmail,
} from '@/lib/email/send-maintenance-review'
import { sendNoteNotificationEmail } from '@/lib/email/send-note-notification'
import { sendWorkOrderRejectedEmail } from '@/lib/email/send-rejection-notification'
import {
  APPROVAL_REQUIRED_ROLES,
  MAIN_TABLE_STATUSES,
  REJECTABLE_MAIN_STATUSES,
  addWorkOrderNoteSchema,
  approveWorkOrderSchema,
  changePrioritySchema,
  changeStatusSchema,
  createWorkOrderSchema,
  rejectWorkOrderSchema,
  transitionStatusSchema,
  updateRecurringWorkOrderSchema,
  updateWorkOrderSchema,
  type ITRequestType,
  type Property,
  type WorkOrderCategory,
  type WorkOrderPriority,
  type WorkOrderStatus,
} from '@/lib/schemas/work-order'
import { createClient } from '@/lib/supabase/server'
import { syncWorkOrderAttachments } from '@/lib/work-orders/attachments'
import { fetchAssignableUsers } from '@/lib/work-orders/assignable-users'
import {
  echoMarketingAnswers,
  marketingQuestionSet,
  readMarketingAnswers,
  validateMarketingAnswers,
  type MarketingAnswers,
  type MarketingDetails,
} from '@/lib/work-orders/marketing-questions'
import { getCategoryApprovers } from '@/lib/work-orders/category-approvers'
import {
  fetchDefaultAssigneeRules,
  resolveDefaultAssignee,
} from '@/lib/work-orders/default-assignees'
import { getProperties } from '@/lib/work-orders/fetch-properties'
import { toPropertyLabels } from '@/lib/work-orders/properties'
import { nextOccurrenceAfter } from '@/lib/work-orders/recurrence'

import type { AuthState } from '../(auth)/auth-state'

type ActorClaims = {
  sub?: string
  user_role?: string
  email?: string
  user_metadata?: { first_name?: string; last_name?: string }
}

// Display name for the person performing the action, for the "assigned by" line.
function actorName(claims: ActorClaims | undefined): string | null {
  const name = [claims?.user_metadata?.first_name, claims?.user_metadata?.last_name]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' ')
  return name || claims?.email || null
}

// Emails the assignee that a work order is now theirs. Never throws: a failed
// notification must not fail the work order create/update it follows.
async function notifyAssignee(
  supabase: Awaited<ReturnType<typeof createClient>>,
  assigneeId: string,
  assignedByName: string | null,
  workOrder: AssignmentWorkOrder
): Promise<void> {
  try {
    const users = await fetchAssignableUsers(supabase)
    const assignee = users.find((u) => u.user_id === assigneeId)
    if (!assignee?.email) return
    await sendWorkOrderAssignmentEmail({
      to: assignee.email,
      assigneeFirstName: assignee.first_name,
      assignedByName,
      workOrder,
    })
  } catch (error) {
    console.error('Failed to send assignment notification', error)
  }
}

// Emails the requester (the work order's creator) that their pending submission
// has been approved. Never throws: a failed notification must not fail the
// approval it follows. No-ops if the creator has no email on file.
async function notifyRequesterApproved(
  supabase: Awaited<ReturnType<typeof createClient>>,
  createdBy: string,
  approvedByName: string | null,
  workOrder: AssignmentWorkOrder
): Promise<void> {
  try {
    const users = await fetchAssignableUsers(supabase)
    const requester = users.find((u) => u.user_id === createdBy)
    if (!requester?.email) return
    await sendWorkOrderApprovedEmail({
      to: requester.email,
      requesterFirstName: requester.first_name,
      approvedByName,
      workOrder,
    })
  } catch (error) {
    console.error('Failed to send approval notification', error)
  }
}

// Emails the creator (requester) that their work order was rejected, with the
// reason. Never throws: a failed notification must not fail the rejection it
// follows. Skips when the rejecter is the creator (an admin rejecting a work
// order they created directly), and no-ops if the creator has no email on file.
async function notifyRequesterRejected(
  supabase: Awaited<ReturnType<typeof createClient>>,
  createdBy: string,
  rejectedById: string,
  rejectedByName: string | null,
  reason: string,
  workOrder: AssignmentWorkOrder
): Promise<void> {
  if (createdBy === rejectedById) return
  try {
    const users = await fetchAssignableUsers(supabase)
    const requester = users.find((u) => u.user_id === createdBy)
    if (!requester?.email) return
    await sendWorkOrderRejectedEmail({
      to: requester.email,
      requesterFirstName: requester.first_name,
      rejectedByName,
      reason,
      workOrder,
    })
  } catch (error) {
    console.error('Failed to send rejection notification', error)
  }
}

// The columns both reject actions select back to build the rejection email.
type RejectedWorkOrderRow = {
  id: string
  work_order_code: string
  title: string
  category: WorkOrderCategory
  priority: WorkOrderPriority
  status: WorkOrderStatus
  property: Property | null
  unit_number: string | null
  due_at: string | null
  description: string
  reported_by_name: string | null
  reported_by_email: string | null
  created_by: string
}

// Resolves a property key to its display name for notification emails.
// Property names are per organization, so they come from the database rather
// than a constant.
async function resolvePropertyName(
  property: Property | null
): Promise<string | null> {
  if (!property) return null
  const labels = toPropertyLabels(await getProperties())
  return labels[property] ?? property
}

async function rejectedRowToWorkOrder(
  row: RejectedWorkOrderRow
): Promise<AssignmentWorkOrder> {
  return {
    id: row.id,
    code: row.work_order_code,
    title: row.title,
    category: row.category,
    priority: row.priority,
    status: row.status,
    property: row.property,
    propertyName: await resolvePropertyName(row.property),
    unitNumber: row.unit_number,
    dueAt: row.due_at,
    description: row.description,
    reporterName: row.reported_by_name,
    reporterEmail: row.reported_by_email,
  }
}

// Emails each of the category's designated approvers that a work order is
// waiting in the approval queue. Each approver gets a separate email so the
// greeting uses their own name and recipients do not see each other's
// addresses. Never throws: a failed notification must not fail the work order
// creation it follows. No-ops for categories without configured approvers.
async function notifyCategoryApprovers(
  supabase: Awaited<ReturnType<typeof createClient>>,
  category: WorkOrderCategory,
  submittedByName: string | null,
  workOrder: AssignmentWorkOrder
): Promise<void> {
  try {
    const approvers = await getCategoryApprovers(supabase, category)
    const results = await Promise.all(
      approvers.map((approver) =>
        sendApprovalRequestEmail({
          to: approver.email,
          approverName: approver.name,
          submittedByName,
          workOrder,
        })
      )
    )
    for (const result of results) {
      if (result.error) {
        console.error('Failed to send approval request notification', result.error)
      }
    }
  } catch (error) {
    console.error('Failed to send approval request notification', error)
  }
}

// Writes the optional note that the approve and close forms collect alongside
// their own fields. The text becomes an ordinary work order note, so it lands in
// the notes list and fires the same note notifications as one added by hand.
// Called after the status change commits, which means a brand-new assignee is
// among the recipients. Returns an error message when the insert fails; the
// status change has already succeeded by then, so callers report the failure
// instead of rolling back.
async function addInlineNote(
  supabase: Awaited<ReturnType<typeof createClient>>,
  workOrderId: string,
  authorId: string,
  body: string | undefined
): Promise<string | null> {
  if (!body) return null
  const { error } = await supabase.from('work_order_notes').insert({
    work_order_id: workOrderId,
    body,
    created_by: authorId,
  })
  return error ? error.message : null
}

// Emails the community's reviewer when a maintenance work order reaches
// Completed. The database has already routed it (reviewer_id) by then.
// Recurring jobs are left to the daily summary so routine work does not flood
// the reviewer's inbox. Never throws: the status change already stands.
async function notifyMaintenanceReviewer(
  supabase: Awaited<ReturnType<typeof createClient>>,
  workOrderId: string,
  completedByName: string | null
): Promise<void> {
  try {
    const { data: wo } = await supabase
      .from('work_orders')
      .select(
        'id, work_order_code, title, category, status, property, unit_number, resolution, reviewer_id, recurring_work_order_id'
      )
      .eq('id', workOrderId)
      .maybeSingle<{
        id: string
        work_order_code: string
        title: string
        category: WorkOrderCategory
        status: WorkOrderStatus
        property: Property | null
        unit_number: string | null
        resolution: string | null
        reviewer_id: string | null
        recurring_work_order_id: string | null
      }>()
    if (
      !wo ||
      wo.category !== 'maintenance' ||
      wo.status !== 'done' ||
      !wo.reviewer_id ||
      wo.recurring_work_order_id
    ) {
      return
    }
    const users = await fetchAssignableUsers(supabase)
    const reviewer = users.find((u) => u.user_id === wo.reviewer_id)
    if (!reviewer?.email) return
    const result = await sendReviewRequestEmail({
      to: reviewer.email,
      reviewerFirstName: reviewer.first_name,
      completedByName,
      resolution: wo.resolution,
      workOrder: {
        id: wo.id,
        code: wo.work_order_code,
        title: wo.title,
        propertyName: await resolvePropertyName(wo.property),
        unitNumber: wo.unit_number,
      },
    })
    if (result.error) {
      console.error('Failed to send review request', result.error)
    }
  } catch (error) {
    console.error('Failed to send review request', error)
  }
}

const FILER_ROLES = ['administrator', 'requester'] as const
const EDITOR_ROLES = ['administrator', 'requester'] as const

type EditorRole = (typeof EDITOR_ROLES)[number]

// What status changes each restricted role is allowed to make.
const TECHNICIAN_TRANSITIONS: Record<string, WorkOrderStatus> = {
  open: 'in_progress',
  in_progress: 'done',
}
const INSPECTOR_TRANSITIONS: Record<string, WorkOrderStatus> = {
  done: 'closed',
}

function formError(
  fieldErrors: Record<string, string[]> | undefined,
  values: Record<string, string>,
  message?: string
): AuthState {
  return { status: 'error', fieldErrors, values, message }
}

// A marketing request type with its own question set is answered in md_*
// fields. Validate them for the chosen type; details is null when the type has
// no question set (or the work order is not marketing), meaning the generic
// brief applies.
function readMarketingDetails(
  category: string,
  requestType: string,
  formData: FormData
): {
  answers: MarketingAnswers
  details: MarketingDetails | null
  errors: Record<string, string[]>
} {
  const answers = readMarketingAnswers(formData)
  const set = category === 'marketing' ? marketingQuestionSet(requestType) : null
  if (!set) return { answers, details: null, errors: {} }
  const result = validateMarketingAnswers(set, answers)
  const errors: Record<string, string[]> = {}
  for (const [name, message] of Object.entries(result.errors)) {
    errors[name] = [message]
  }
  return { answers, details: result.details, errors }
}

// The marketing columns written on create and update. A request type with a
// question set stores its answers in marketing_details and leaves the generic
// brief columns empty; every other type keeps the brief.
function marketingColumns(
  data: {
    marketingRequestType?: string
    marketingRequestTypeOther?: string
    marketingEventName?: string
    marketingTargetAudience?: string[]
    marketingTargetAudienceOther?: string
    marketingKeyMessage?: string
    marketingSizeFormat?: string[]
    marketingSizeFormatOther?: string
  },
  details: MarketingDetails | null
) {
  const brief = details === null
  return {
    marketing_request_type: data.marketingRequestType ?? null,
    marketing_request_type_other: data.marketingRequestTypeOther ?? null,
    marketing_event_name: brief ? (data.marketingEventName ?? null) : null,
    marketing_target_audience: brief
      ? (data.marketingTargetAudience ?? null)
      : null,
    marketing_target_audience_other: brief
      ? (data.marketingTargetAudienceOther ?? null)
      : null,
    marketing_key_message: brief ? (data.marketingKeyMessage ?? null) : null,
    marketing_size_format: brief ? (data.marketingSizeFormat ?? null) : null,
    marketing_size_format_other: brief
      ? (data.marketingSizeFormatOther ?? null)
      : null,
    marketing_details: details,
  }
}

export async function createWorkOrderAction(
  _prev: AuthState,
  formData: FormData
): Promise<AuthState> {
  const marketingTargetAudience = formData
    .getAll('marketingTargetAudience')
    .map((v) => String(v))
  const marketingSizeFormat = formData
    .getAll('marketingSizeFormat')
    .map((v) => String(v))
  // Calendar-style alert lead times arrive as repeated form fields.
  const reminderLeadDays = formData
    .getAll('reminderLeadDays')
    .map((v) => String(v))
  const notifyRecipients = formData
    .getAll('notifyRecipients')
    .map((v) => String(v))
    .filter((v) => v.length > 0)
  const raw = {
    title: String(formData.get('title') ?? ''),
    category: String(formData.get('category') ?? ''),
    priority: String(formData.get('priority') ?? ''),
    property: String(formData.get('property') ?? ''),
    unitNumber: String(formData.get('unitNumber') ?? ''),
    dueAt: String(formData.get('dueAt') ?? ''),
    description: String(formData.get('description') ?? ''),
    assignedTo: String(formData.get('assignedTo') ?? ''),
    reportedByName: String(formData.get('reportedByName') ?? ''),
    reportedByEmail: String(formData.get('reportedByEmail') ?? ''),
    reportedByPhone: String(formData.get('reportedByPhone') ?? ''),
    provider: String(formData.get('provider') ?? ''),
    frequency: String(formData.get('frequency') ?? ''),
    reminderLeadDays,
    notifyRecipients,
    itRequestType: String(formData.get('itRequestType') ?? ''),
    marketingRequestType: String(formData.get('marketingRequestType') ?? ''),
    marketingRequestTypeOther: String(
      formData.get('marketingRequestTypeOther') ?? ''
    ),
    marketingEventName: String(formData.get('marketingEventName') ?? ''),
    marketingTargetAudience,
    marketingTargetAudienceOther: String(
      formData.get('marketingTargetAudienceOther') ?? ''
    ),
    marketingKeyMessage: String(formData.get('marketingKeyMessage') ?? ''),
    marketingSizeFormat,
    marketingSizeFormatOther: String(
      formData.get('marketingSizeFormatOther') ?? ''
    ),
  }
  const marketing = readMarketingDetails(
    raw.category,
    raw.marketingRequestType,
    formData
  )
  // AuthState.values is a flat string map, so the multi-selects are echoed back
  // as comma-joined strings for the form to re-hydrate on validation errors.
  const values = {
    ...raw,
    marketingTargetAudience: marketingTargetAudience.join(','),
    marketingSizeFormat: marketingSizeFormat.join(','),
    reminderLeadDays: reminderLeadDays.join(','),
    notifyRecipients: notifyRecipients.join(','),
    ...echoMarketingAnswers(marketing.answers),
  }

  const parsed = createWorkOrderSchema.safeParse(raw)
  if (!parsed.success || Object.keys(marketing.errors).length > 0) {
    return formError(
      {
        ...(parsed.success ? {} : z4FieldErrors(parsed.error)),
        ...marketing.errors,
      },
      values
    )
  }

  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as ActorClaims | undefined

  if (!claims?.sub) {
    return formError(undefined, values, 'You must be signed in to file a work order.')
  }

  if (!FILER_ROLES.includes(claims.user_role as (typeof FILER_ROLES)[number])) {
    return formError(
      undefined,
      values,
      'Your role is not permitted to create work orders.'
    )
  }

  // Requester submissions enter the approval queue; admins create approved
  // work orders directly. RLS independently enforces the same mapping, so a
  // tampered request cannot skip approval.
  const needsApproval = APPROVAL_REQUIRED_ROLES.has(
    claims.user_role as 'requester'
  )
  const initialStatus: WorkOrderStatus = needsApproval ? 'pending' : 'open'

  // Submissions that need approval are assigned by the administrator at
  // approval time, so the form omits the assignee field for those roles and any
  // value that arrives anyway is dropped here.
  // A work order that goes live with nobody picked falls to its category's
  // default assignee, so it never sits in the main list unowned.
  const assignedTo = needsApproval
    ? undefined
    : (parsed.data.assignedTo ??
      resolveDefaultAssignee(
        await fetchDefaultAssigneeRules(supabase),
        parsed.data.category,
        parsed.data.itRequestType
      ) ??
      undefined)

  // When a frequency is set, the work order is filed as a recurring order: create
  // the template first, then file its first occurrence below, linked to it. The
  // template's next_due_at points at the second occurrence, which pg_cron will
  // generate; later occurrences advance from there. one_time has no second
  // occurrence, so the template is created already inactive.
  let recurringWorkOrderId: string | null = null
  if (parsed.data.frequency && parsed.data.dueAt) {
    const leadDays = parsed.data.reminderLeadDays ?? []
    // The work order's Recipients are the schedule's recipients: emailed the
    // reminders and copied into each generated occurrence's notify_recipients.
    const recipients = parsed.data.notifyRecipients
    // Occurrences must be generated before the earliest alert can fire, so the
    // generation window covers the largest lead time (at least the 30-day default).
    const generationLeadDays = Math.max(30, ...leadDays)

    const { data: template, error: templateError } = await supabase
      .from('recurring_work_orders')
      .insert({
        title: parsed.data.title,
        category: parsed.data.category,
        priority: parsed.data.priority,
        property: parsed.data.property ?? null,
        unit_number: parsed.data.unitNumber ?? null,
        description: parsed.data.description,
        provider: parsed.data.provider ?? null,
        assigned_to: assignedTo ?? null,
        frequency: parsed.data.frequency,
        anchor_date: parsed.data.dueAt.slice(0, 10),
        next_due_at: nextOccurrenceAfter(
          parsed.data.dueAt,
          parsed.data.frequency
        ),
        reminder_lead_days: leadDays,
        reminder_recipients: recipients,
        generation_lead_days: generationLeadDays,
        active: parsed.data.frequency !== 'one_time',
        created_by: claims.sub,
        updated_by: claims.sub,
      })
      .select('id')
      .single()

    if (templateError) {
      return formError(undefined, values, templateError.message)
    }
    recurringWorkOrderId = template.id
  }

  const { data: workOrderData, error } = await supabase
    .from('work_orders')
    .insert({
      title: parsed.data.title,
      category: parsed.data.category,
      priority: parsed.data.priority,
      property: parsed.data.property ?? null,
      unit_number: parsed.data.unitNumber ?? null,
      due_at: parsed.data.dueAt ?? null,
      description: parsed.data.description,
      provider: parsed.data.provider ?? null,
      recurring_work_order_id: recurringWorkOrderId,
      it_request_type: parsed.data.itRequestType ?? null,
      reported_by_name: parsed.data.reportedByName ?? null,
      reported_by_email: parsed.data.reportedByEmail ?? null,
      reported_by_phone: parsed.data.reportedByPhone ?? null,
      ...marketingColumns(parsed.data, marketing.details),
      status: initialStatus,
      assigned_to: assignedTo ?? null,
      notify_recipients: parsed.data.notifyRecipients,
      created_by: claims.sub,
      updated_by: claims.sub,
    })
    .select('id, work_order_code')
    .single()

  if (error) {
    return formError(undefined, values, error.message)
  }

  // Insert any notes submitted alongside the form. Notes are optional and
  // their failure must not block the work order creation, so errors are
  // silently ignored here.
  const noteValues = formData
    .getAll('note')
    .map((v) => String(v).trim())
    .filter((v) => v.length > 0 && v.length <= 10000)

  if (noteValues.length > 0) {
    await supabase.from('work_order_notes').insert(
      noteValues.map((body) => ({
        work_order_id: workOrderData.id,
        body,
        created_by: claims.sub,
      }))
    )
  }

  // Link any images uploaded with the form. Failures must not block creation,
  // so the helper is best-effort and any error is logged.
  try {
    await syncWorkOrderAttachments(
      supabase,
      workOrderData.id,
      formData,
      claims.sub,
      parsed.data.category
    )
  } catch (attachmentError) {
    console.error('Failed to attach work order images', attachmentError)
  }

  const notificationWorkOrder: AssignmentWorkOrder = {
    id: workOrderData.id,
    code: workOrderData.work_order_code,
    title: parsed.data.title,
    category: parsed.data.category,
    priority: parsed.data.priority,
    status: initialStatus,
    property: parsed.data.property ?? null,
    propertyName: await resolvePropertyName(parsed.data.property ?? null),
    unitNumber: parsed.data.unitNumber ?? null,
    dueAt: parsed.data.dueAt ?? null,
    description: parsed.data.description,
    reporterName: parsed.data.reportedByName ?? null,
    reporterEmail: parsed.data.reportedByEmail ?? null,
  }

  // Notify the assignee (unless they assigned it to themselves).
  if (assignedTo && assignedTo !== claims.sub) {
    await notifyAssignee(
      supabase,
      assignedTo,
      actorName(claims),
      notificationWorkOrder
    )
  }

  // A submission that needs approval pings the category's approvers.
  if (initialStatus === 'pending') {
    await notifyCategoryApprovers(
      supabase,
      parsed.data.category,
      actorName(claims),
      notificationWorkOrder
    )
  }

  revalidatePath('/work-orders')
  // Flash a toast on the destination; requester submissions land in the approval
  // queue, admins create approved work orders directly.
  redirect(`/work-orders?flash=${initialStatus === 'pending' ? 'submitted' : 'created'}`)
}

// Full edit for administrators and requesters. RLS and the
// column-immutability trigger enforce the same boundary in the database.
export async function updateWorkOrderAction(
  workOrderId: string,
  _prev: AuthState,
  formData: FormData
): Promise<AuthState> {
  const marketingTargetAudience = formData
    .getAll('marketingTargetAudience')
    .map((v) => String(v))
  const marketingSizeFormat = formData
    .getAll('marketingSizeFormat')
    .map((v) => String(v))
  const notifyRecipients = formData
    .getAll('notifyRecipients')
    .map((v) => String(v))
    .filter((v) => v.length > 0)
  const raw = {
    title: String(formData.get('title') ?? ''),
    category: String(formData.get('category') ?? ''),
    priority: String(formData.get('priority') ?? ''),
    property: String(formData.get('property') ?? ''),
    unitNumber: String(formData.get('unitNumber') ?? ''),
    dueAt: String(formData.get('dueAt') ?? ''),
    description: String(formData.get('description') ?? ''),
    assignedTo: String(formData.get('assignedTo') ?? ''),
    notifyRecipients,
    reportedByName: String(formData.get('reportedByName') ?? ''),
    reportedByEmail: String(formData.get('reportedByEmail') ?? ''),
    reportedByPhone: String(formData.get('reportedByPhone') ?? ''),
    provider: String(formData.get('provider') ?? ''),
    status: String(formData.get('status') ?? ''),
    resolution: String(formData.get('resolution') ?? ''),
    validatedBy: String(formData.get('validatedBy') ?? ''),
    itRequestType: String(formData.get('itRequestType') ?? ''),
    marketingRequestType: String(formData.get('marketingRequestType') ?? ''),
    marketingRequestTypeOther: String(
      formData.get('marketingRequestTypeOther') ?? ''
    ),
    marketingEventName: String(formData.get('marketingEventName') ?? ''),
    marketingTargetAudience,
    marketingTargetAudienceOther: String(
      formData.get('marketingTargetAudienceOther') ?? ''
    ),
    marketingKeyMessage: String(formData.get('marketingKeyMessage') ?? ''),
    marketingSizeFormat,
    marketingSizeFormatOther: String(
      formData.get('marketingSizeFormatOther') ?? ''
    ),
  }
  const marketing = readMarketingDetails(
    raw.category,
    raw.marketingRequestType,
    formData
  )
  const values = {
    ...raw,
    marketingTargetAudience: marketingTargetAudience.join(','),
    marketingSizeFormat: marketingSizeFormat.join(','),
    notifyRecipients: notifyRecipients.join(','),
    ...echoMarketingAnswers(marketing.answers),
  }

  const parsed = updateWorkOrderSchema.safeParse(raw)
  if (!parsed.success || Object.keys(marketing.errors).length > 0) {
    return formError(
      {
        ...(parsed.success ? {} : z4FieldErrors(parsed.error)),
        ...marketing.errors,
      },
      values
    )
  }

  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as ActorClaims | undefined

  if (!claims?.sub) {
    return formError(undefined, values, 'You must be signed in to edit a work order.')
  }

  if (!EDITOR_ROLES.includes(claims.user_role as EditorRole)) {
    return formError(
      undefined,
      values,
      'Your role is not permitted to edit work orders.'
    )
  }

  // Read the current creator/assignee (and code) first so we can authorize the
  // edit and tell whether it reassigns the work order before notifying.
  const { data: existing } = await supabase
    .from('work_orders')
    .select('created_by, assigned_to, work_order_code, status')
    .eq('id', workOrderId)
    .maybeSingle<{
      created_by: string
      assigned_to: string | null
      work_order_code: string
      status: WorkOrderStatus
    }>()

  if (!existing) {
    return formError(undefined, values, 'Work order not found.')
  }

  // Requesters may only edit work orders they created or are assigned to;
  // administrators may edit any. RLS enforces this independently, but checking
  // here returns a clear error instead of a silent no-op update.
  if (
    claims.user_role === 'requester' &&
    existing.created_by !== claims.sub &&
    existing.assigned_to !== claims.sub
  ) {
    return formError(
      undefined,
      values,
      'You can only edit work orders you created or are assigned to.'
    )
  }

  // A submission still waiting on approval is assigned by the administrator who
  // approves it, so a non-admin editing their own pending or rejected work order
  // cannot set the assignee. The form hides the field in that case; this keeps a
  // hand-crafted request from setting it anyway.
  const canAssign =
    claims.user_role === 'administrator' ||
    (existing.status !== 'pending' && existing.status !== 'rejected')
  const assignedTo = canAssign ? parsed.data.assignedTo : existing.assigned_to

  const { error } = await supabase
    .from('work_orders')
    .update({
      title: parsed.data.title,
      category: parsed.data.category,
      priority: parsed.data.priority,
      property: parsed.data.property ?? null,
      unit_number: parsed.data.unitNumber ?? null,
      due_at: parsed.data.dueAt ?? null,
      description: parsed.data.description,
      provider: parsed.data.provider ?? null,
      reported_by_name: parsed.data.reportedByName ?? null,
      reported_by_email: parsed.data.reportedByEmail ?? null,
      reported_by_phone: parsed.data.reportedByPhone ?? null,
      status: parsed.data.status,
      resolution: parsed.data.resolution ?? null,
      validated_by: parsed.data.validatedBy ?? null,
      it_request_type: parsed.data.itRequestType ?? null,
      ...marketingColumns(parsed.data, marketing.details),
      assigned_to: assignedTo ?? null,
      notify_recipients: parsed.data.notifyRecipients,
      updated_by: claims.sub,
    })
    .eq('id', workOrderId)

  if (error) {
    return formError(undefined, values, error.message)
  }

  // Apply image additions and removals. Best-effort, so a storage hiccup does
  // not fail the edit that already saved.
  try {
    await syncWorkOrderAttachments(
      supabase,
      workOrderId,
      formData,
      claims.sub,
      parsed.data.category
    )
  } catch (attachmentError) {
    console.error('Failed to sync work order images', attachmentError)
  }

  // Notify the assignee only when the assignee actually changed to someone new
  // (and not the editor themselves).
  const newAssignee = assignedTo
  if (
    newAssignee &&
    newAssignee !== existing?.assigned_to &&
    newAssignee !== claims.sub
  ) {
    await notifyAssignee(supabase, newAssignee, actorName(claims), {
      id: workOrderId,
      code: existing?.work_order_code ?? '',
      title: parsed.data.title,
      category: parsed.data.category,
      priority: parsed.data.priority,
      status: parsed.data.status,
      property: parsed.data.property ?? null,
      propertyName: await resolvePropertyName(parsed.data.property ?? null),
      unitNumber: parsed.data.unitNumber ?? null,
      dueAt: parsed.data.dueAt ?? null,
      description: parsed.data.description,
      reporterName: parsed.data.reportedByName ?? null,
      reporterEmail: parsed.data.reportedByEmail ?? null,
    })
  }

  if (parsed.data.status === 'done' && existing.status !== 'done') {
    await notifyMaintenanceReviewer(supabase, workOrderId, actorName(claims))
  }

  revalidatePath('/work-orders')
  revalidatePath(`/work-orders/${workOrderId}/edit`)
  redirect('/work-orders?flash=updated')
}

// Status-only update for technicians (open -> in_progress -> done) and
// inspectors (done -> closed). The action picks the target status from the
// caller's role plus the work order's current status, so the form only needs
// to submit a single action without selecting a target.
export async function transitionWorkOrderStatusAction(
  workOrderId: string,
  currentStatus: WorkOrderStatus,
  _prev: AuthState,
  formData: FormData
): Promise<AuthState> {
  const raw = {
    status: String(formData.get('status') ?? ''),
    resolution: String(formData.get('resolution') ?? ''),
    validatedBy: String(formData.get('validatedBy') ?? ''),
    note: String(formData.get('note') ?? ''),
  }
  const parsed = transitionStatusSchema.safeParse(raw)
  if (!parsed.success) {
    return formError(z4FieldErrors(parsed.error), raw)
  }

  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as
    | { sub?: string; user_role?: string }
    | undefined

  if (!claims?.sub) {
    return formError(undefined, raw, 'You must be signed in to update a work order.')
  }

  const role = claims.user_role
  const allowed =
    role === 'technician'
      ? TECHNICIAN_TRANSITIONS[currentStatus]
      : role === 'inspector'
        ? INSPECTOR_TRANSITIONS[currentStatus]
        : undefined

  if (!allowed) {
    return formError(
      undefined,
      raw,
      'Your role cannot change this work order from its current status.'
    )
  }

  if (allowed !== parsed.data.status) {
    return formError(
      undefined,
      raw,
      `Your role can only move this work order to "${allowed}".`
    )
  }

  const { error } = await supabase
    .from('work_orders')
    .update({
      status: parsed.data.status,
      // A resolution is collected (and required) only when completing the work.
      ...(parsed.data.status === 'done'
        ? { resolution: parsed.data.resolution ?? null }
        : {}),
      // Closing (inspector: done -> closed) records who validated the work. The
      // resolution is already present from the earlier move to Done.
      ...(parsed.data.status === 'closed'
        ? { validated_by: parsed.data.validatedBy }
        : {}),
      updated_by: claims.sub,
    })
    .eq('id', workOrderId)

  if (error) {
    return formError(undefined, raw, error.message)
  }

  const noteError = await addInlineNote(
    supabase,
    workOrderId,
    claims.sub,
    parsed.data.note
  )
  if (noteError) {
    // The status change stands, so refresh the affected pages before reporting
    // the note failure in place instead of redirecting on to the list.
    revalidatePath('/work-orders')
    revalidatePath(`/work-orders/${workOrderId}/edit`)
    return formError(
      undefined,
      raw,
      `The status changed, but the note could not be saved: ${noteError}`
    )
  }

  if (parsed.data.status === 'done') {
    await notifyMaintenanceReviewer(
      supabase,
      workOrderId,
      actorName(claims as ActorClaims)
    )
  }

  revalidatePath('/work-orders')
  revalidatePath(`/work-orders/${workOrderId}/edit`)
  redirect('/work-orders?flash=status')
}

// Inline status change from the work order detail page. Available to admins,
// the assignee, and the creator, who may move an approved work order freely
// between the main workflow statuses. RLS and the column trigger enforce the
// same rules in the database. Returns a result object (no redirect) so the
// detail page control can update in place.
export async function changeWorkOrderStatusAction(
  workOrderId: string,
  status: string,
  resolution?: string,
  validatedBy?: string,
  note?: string
): Promise<{ status: 'success' | 'error'; message?: string }> {
  const parsed = changeStatusSchema.safeParse({
    status,
    resolution,
    validatedBy,
    note,
  })
  if (!parsed.success) {
    return {
      status: 'error',
      message: parsed.error.issues[0]?.message ?? 'Choose a valid status.',
    }
  }

  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as ActorClaims | undefined

  if (!claims?.sub) {
    return { status: 'error', message: 'You must be signed in.' }
  }

  const { data: existing } = await supabase
    .from('work_orders')
    .select('created_by, assigned_to, status, resolution')
    .eq('id', workOrderId)
    .maybeSingle<{
      created_by: string
      assigned_to: string | null
      status: WorkOrderStatus
      resolution: string | null
    }>()

  if (!existing) {
    return { status: 'error', message: 'Work order not found.' }
  }

  const canChange =
    claims.user_role === 'administrator' ||
    existing.created_by === claims.sub ||
    existing.assigned_to === claims.sub
  if (!canChange) {
    return {
      status: 'error',
      message: 'You are not permitted to change this work order’s status.',
    }
  }

  // Pending and rejected work orders move through the approval flow, not here.
  if (!(MAIN_TABLE_STATUSES as readonly WorkOrderStatus[]).includes(existing.status)) {
    return {
      status: 'error',
      message: 'This work order is not in the active workflow.',
    }
  }

  // Closing records who validated the work and requires a resolution. A work
  // order already Done carries one from that step; moving straight from Open or
  // In Progress to Closed supplies it now (the dialog collects it).
  let closureFields: Record<string, unknown> = {}
  if (parsed.data.status === 'closed') {
    const effectiveResolution = parsed.data.resolution ?? existing.resolution
    if (!effectiveResolution) {
      return {
        status: 'error',
        message: 'A resolution is required to close a work order.',
      }
    }
    closureFields = {
      resolution: effectiveResolution,
      validated_by: parsed.data.validatedBy,
    }
  }

  const { error } = await supabase
    .from('work_orders')
    .update({
      status: parsed.data.status,
      // Persist the resolution only when completing; required by the schema.
      ...(parsed.data.status === 'done'
        ? { resolution: parsed.data.resolution ?? null }
        : {}),
      ...closureFields,
      updated_by: claims.sub,
    })
    .eq('id', workOrderId)

  if (error) {
    return { status: 'error', message: error.message }
  }

  const noteError = await addInlineNote(
    supabase,
    workOrderId,
    claims.sub,
    parsed.data.note
  )

  if (parsed.data.status === 'done' && existing.status !== 'done') {
    await notifyMaintenanceReviewer(supabase, workOrderId, actorName(claims))
  }

  revalidatePath('/work-orders')
  revalidatePath('/work-orders/mine')
  revalidatePath(`/work-orders/${workOrderId}`)
  revalidatePath(`/work-orders/${workOrderId}/edit`)
  // The status change stands either way, so a failed note is reported in the
  // success message rather than as an error the caller would roll back.
  return noteError
    ? {
        status: 'success',
        message: `Status updated, but the note could not be saved: ${noteError}`,
      }
    : { status: 'success' }
}

// ── Maintenance review ──────────────────────────────────────────────────────
// A Completed maintenance work order waits for the community's reviewer (its
// Executive Director, or a backup). The database decides who may close it and
// records the closer as "Validated by"; these actions are the reviewer's
// buttons on the work order page and the review list.

type ReviewResult = { status: 'success' | 'error'; message?: string }

function revalidateReview(workOrderId: string): void {
  revalidatePath('/work-orders')
  revalidatePath('/work-orders/mine')
  revalidatePath('/work-orders/review')
  revalidatePath(`/work-orders/${workOrderId}`)
}

export async function approveMaintenanceReviewAction(
  workOrderId: string,
  note?: string
): Promise<ReviewResult> {
  const trimmedNote = note?.trim() || undefined
  if (trimmedNote && trimmedNote.length > 10000) {
    return { status: 'error', message: 'The note is too long.' }
  }
  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as ActorClaims | undefined
  if (!claims?.sub) return { status: 'error', message: 'You must be signed in.' }

  const { data, error } = await supabase
    .from('work_orders')
    .update({
      status: 'closed',
      validated_by: claims.sub,
      updated_by: claims.sub,
    })
    .eq('id', workOrderId)
    .eq('category', 'maintenance')
    .eq('status', 'done')
    .select('id')
  if (error) return { status: 'error', message: error.message }
  if (!data || data.length === 0) {
    return {
      status: 'error',
      message:
        'This work order is no longer waiting for review, or you are not its reviewer.',
    }
  }

  const noteError = await addInlineNote(supabase, workOrderId, claims.sub, trimmedNote)
  revalidateReview(workOrderId)
  return noteError
    ? { status: 'success', message: `Closed, but the note could not be saved: ${noteError}` }
    : { status: 'success' }
}

export async function sendBackMaintenanceReviewAction(
  workOrderId: string,
  reason: string
): Promise<ReviewResult> {
  const trimmed = reason.trim()
  if (!trimmed) {
    return { status: 'error', message: 'Say what still needs to be done.' }
  }
  if (trimmed.length > 2000) {
    return { status: 'error', message: 'The reason is too long.' }
  }
  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as ActorClaims | undefined
  if (!claims?.sub) return { status: 'error', message: 'You must be signed in.' }

  const { data: wo } = await supabase
    .from('work_orders')
    .select('id, work_order_code, title, property, unit_number, assigned_to, completed_by')
    .eq('id', workOrderId)
    .maybeSingle<{
      id: string
      work_order_code: string
      title: string
      property: Property | null
      unit_number: string | null
      assigned_to: string | null
      completed_by: string | null
    }>()
  if (!wo) return { status: 'error', message: 'Work order not found.' }

  // Back to the technician it is assigned to (or, if nobody is assigned, the
  // person who marked it Completed), so the fix returns to the same hands.
  const technicianId = wo.assigned_to ?? wo.completed_by
  const { data, error } = await supabase
    .from('work_orders')
    .update({
      status: 'in_progress',
      assigned_to: technicianId,
      updated_by: claims.sub,
    })
    .eq('id', workOrderId)
    .eq('category', 'maintenance')
    .eq('status', 'done')
    .select('id')
  if (error) return { status: 'error', message: error.message }
  if (!data || data.length === 0) {
    return {
      status: 'error',
      message:
        'This work order is no longer waiting for review, or you are not its reviewer.',
    }
  }

  const noteError = await addInlineNote(
    supabase,
    workOrderId,
    claims.sub,
    `Sent back for more work: ${trimmed}`
  )

  if (technicianId && technicianId !== claims.sub) {
    try {
      const users = await fetchAssignableUsers(supabase)
      const technician = users.find((u) => u.user_id === technicianId)
      if (technician?.email) {
        const result = await sendSentBackEmail({
          to: technician.email,
          technicianFirstName: technician.first_name,
          reviewerName: actorName(claims),
          reason: trimmed,
          workOrder: {
            id: wo.id,
            code: wo.work_order_code,
            title: wo.title,
            propertyName: await resolvePropertyName(wo.property),
            unitNumber: wo.unit_number,
          },
        })
        if (result.error) console.error('Failed to send sent-back email', result.error)
      }
    } catch (err) {
      console.error('Failed to send sent-back email', err)
    }
  }

  revalidateReview(workOrderId)
  return noteError
    ? { status: 'success', message: `Sent back, but the reason could not be saved as a note: ${noteError}` }
    : { status: 'success' }
}

// Closes several waiting work orders at once from the review list. Each is
// checked by the database on its own, so one refusal does not stop the rest.
export async function approveMaintenanceReviewsAction(
  workOrderIds: string[]
): Promise<{ closed: number; failed: number; message?: string }> {
  const ids = Array.from(new Set(workOrderIds)).slice(0, 200)
  let closed = 0
  let failed = 0
  let lastError: string | undefined
  for (const id of ids) {
    const result = await approveMaintenanceReviewAction(id)
    if (result.status === 'success') closed++
    else {
      failed++
      lastError = result.message
    }
  }
  return { closed, failed, message: failed ? lastError : undefined }
}

// Inline priority change from the detail page. Admin-only: unlike status, the
// assignee and creator cannot reprioritize. No workflow rules apply, so this
// just updates the field.
export async function changeWorkOrderPriorityAction(
  workOrderId: string,
  priority: string
): Promise<{ status: 'success' | 'error'; message?: string }> {
  const parsed = changePrioritySchema.safeParse({ priority })
  if (!parsed.success) {
    return {
      status: 'error',
      message: parsed.error.issues[0]?.message ?? 'Choose a valid priority.',
    }
  }

  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as ActorClaims | undefined

  if (!claims?.sub) {
    return { status: 'error', message: 'You must be signed in.' }
  }
  if (claims.user_role !== 'administrator') {
    return {
      status: 'error',
      message: 'Only administrators can change priority.',
    }
  }

  const { error } = await supabase
    .from('work_orders')
    .update({ priority: parsed.data.priority, updated_by: claims.sub })
    .eq('id', workOrderId)

  if (error) {
    return { status: 'error', message: error.message }
  }

  revalidatePath('/work-orders')
  revalidatePath('/work-orders/mine')
  revalidatePath(`/work-orders/${workOrderId}`)
  revalidatePath(`/work-orders/${workOrderId}/edit`)
  return { status: 'success' }
}

// Admin-only: move a pending work order into the live workflow. Clears
// any prior rejection metadata in case the row was previously rejected
// and is being resurrected.
export async function approveWorkOrderAction(
  workOrderId: string,
  _prev: AuthState,
  formData: FormData
): Promise<AuthState> {
  // Approving is also where the assignee gets set, so the approval queue's form
  // carries an optional assignedTo. The detail page's Approve button has no such
  // field, and a Select with nothing chosen may submit nothing at all, so a
  // hidden marker says whether the submission had an opinion about the assignee.
  // Without it, an approval from the detail page would silently unassign the row.
  const assigneeSubmitted = formData.get('assigneeSubmitted') === '1'
  const raw = {
    assignedTo: String(formData.get('assignedTo') ?? ''),
    note: String(formData.get('note') ?? ''),
  }
  const parsed = approveWorkOrderSchema.safeParse(raw)
  if (!parsed.success) {
    return formError(z4FieldErrors(parsed.error), raw)
  }

  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as ActorClaims | undefined

  if (!claims?.sub) {
    return formError(undefined, raw, 'You must be signed in to approve.')
  }
  if (claims.user_role !== 'administrator') {
    return formError(undefined, raw, 'Only administrators can approve work orders.')
  }

  // Select the approved row back so we can email the requester. The fields
  // mirror the assignment notification's shape.
  const { data: workOrder, error } = await supabase
    .from('work_orders')
    .update({
      status: 'open',
      rejected_reason: null,
      rejected_at: null,
      rejected_by: null,
      // Leaving the dropdown empty means "approve without assigning" (unless a
      // default assignee applies below), so the column is written either way
      // rather than left at its previous value.
      ...(assigneeSubmitted
        ? { assigned_to: parsed.data.assignedTo ?? null }
        : {}),
      updated_by: claims.sub,
    })
    .eq('id', workOrderId)
    .select(
      'id, work_order_code, title, category, priority, status, property, unit_number, due_at, description, reported_by_name, reported_by_email, created_by, assigned_to, it_request_type'
    )
    .single<{
      id: string
      work_order_code: string
      title: string
      category: WorkOrderCategory
      priority: WorkOrderPriority
      status: WorkOrderStatus
      property: Property | null
      unit_number: string | null
      due_at: string | null
      description: string
      reported_by_name: string | null
      reported_by_email: string | null
      created_by: string
      assigned_to: string | null
      it_request_type: ITRequestType | null
    }>()

  if (error) {
    return formError(undefined, raw, error.message)
  }

  // Who this approval hands the work to, if anyone. An approval that leaves the
  // row unassigned falls back to the category's default assignee, so routed
  // work never goes live unowned.
  let newAssignee = assigneeSubmitted ? (parsed.data.assignedTo ?? null) : null
  if (!workOrder.assigned_to) {
    const defaultAssignee = resolveDefaultAssignee(
      await fetchDefaultAssigneeRules(supabase),
      workOrder.category,
      workOrder.it_request_type
    )
    if (defaultAssignee) {
      const { error: assignError } = await supabase
        .from('work_orders')
        .update({ assigned_to: defaultAssignee, updated_by: claims.sub })
        .eq('id', workOrderId)
      if (assignError) {
        console.error('Failed to apply default assignee', assignError)
      } else {
        newAssignee = defaultAssignee
      }
    }
  }

  const approvedWorkOrder: AssignmentWorkOrder = {
    id: workOrder.id,
    code: workOrder.work_order_code,
    title: workOrder.title,
    category: workOrder.category,
    priority: workOrder.priority,
    status: workOrder.status,
    property: workOrder.property,
    propertyName: await resolvePropertyName(workOrder.property),
    unitNumber: workOrder.unit_number,
    dueAt: workOrder.due_at,
    description: workOrder.description,
    reporterName: workOrder.reported_by_name,
    reporterEmail: workOrder.reported_by_email,
  }

  const noteError = await addInlineNote(
    supabase,
    workOrderId,
    claims.sub,
    parsed.data.note
  )

  // Tell the new assignee the work is theirs (unless the approver took it on).
  if (newAssignee && newAssignee !== claims.sub) {
    await notifyAssignee(
      supabase,
      newAssignee,
      actorName(claims),
      approvedWorkOrder
    )
  }

  // Tell the requester their submission is now approved and active.
  await notifyRequesterApproved(
    supabase,
    workOrder.created_by,
    actorName(claims),
    approvedWorkOrder
  )

  revalidatePath('/work-orders/submissions')
  revalidatePath('/work-orders')
  revalidatePath(`/work-orders/${workOrderId}`)
  // The approval stands either way, so a failed note is reported in the success
  // message rather than as an error that would imply nothing happened.
  return noteError
    ? {
        status: 'success',
        message: `Approved, but the note could not be saved: ${noteError}`,
      }
    : { status: 'success', message: 'Approved.' }
}

// Approval-queue reject: only ever called against a pending submission. The
// status filter on the update is the enforcement -- if the row has already
// moved (approved, or rejected a moment ago by someone else), zero rows match
// and this returns a friendly error instead of silently rejecting whatever the
// row has become.
export async function rejectWorkOrderAction(
  workOrderId: string,
  _prev: AuthState,
  formData: FormData
): Promise<AuthState> {
  const raw = { reason: String(formData.get('reason') ?? '') }
  const parsed = rejectWorkOrderSchema.safeParse(raw)
  if (!parsed.success) {
    return formError(z4FieldErrors(parsed.error), raw)
  }

  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as ActorClaims | undefined

  if (!claims?.sub) {
    return formError(undefined, raw, 'You must be signed in to reject.')
  }
  if (claims.user_role !== 'administrator') {
    return formError(undefined, raw, 'Only administrators can reject work orders.')
  }

  // Select the rejected row back so we can email the requester. The fields
  // mirror the approval notification's shape.
  const { data: updated, error } = await supabase
    .from('work_orders')
    .update({
      status: 'rejected',
      rejected_reason: parsed.data.reason,
      rejected_at: new Date().toISOString(),
      rejected_by: claims.sub,
      updated_by: claims.sub,
    })
    .eq('id', workOrderId)
    .eq('status', 'pending')
    .select(
      'id, work_order_code, title, category, priority, status, property, unit_number, due_at, description, reported_by_name, reported_by_email, created_by'
    )
    .maybeSingle<RejectedWorkOrderRow>()

  if (error) {
    return formError(undefined, raw, error.message)
  }
  if (!updated) {
    return formError(undefined, raw, 'This submission is no longer pending.')
  }

  // Tell the requester their submission was rejected, and why.
  await notifyRequesterRejected(
    supabase,
    updated.created_by,
    claims.sub,
    actorName(claims),
    parsed.data.reason,
    await rejectedRowToWorkOrder(updated)
  )

  revalidatePath('/work-orders/submissions')
  revalidatePath('/work-orders')
  return { status: 'success', message: 'Rejected.' }
}

// Admin-only: reject a work order that's already active in the main table --
// e.g. one an admin created directly, bypassing the approval queue, that
// another admin later decides shouldn't proceed. Imperative (positional args,
// no FormData) to match changeWorkOrderStatusAction's calling convention, since
// this is invoked the same way: from a confirm dialog on the detail page.
export async function rejectApprovedWorkOrderAction(
  workOrderId: string,
  reason: string
): Promise<AuthState> {
  const raw = { reason }
  const parsed = rejectWorkOrderSchema.safeParse(raw)
  if (!parsed.success) {
    return formError(z4FieldErrors(parsed.error), raw)
  }

  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as ActorClaims | undefined

  if (!claims?.sub) {
    return formError(undefined, raw, 'You must be signed in to reject.')
  }
  if (claims.user_role !== 'administrator') {
    return formError(undefined, raw, 'Only administrators can reject work orders.')
  }

  // Select the rejected row back so we can email the creator. The fields mirror
  // the approval notification's shape.
  const { data: updated, error } = await supabase
    .from('work_orders')
    .update({
      status: 'rejected',
      rejected_reason: parsed.data.reason,
      rejected_at: new Date().toISOString(),
      rejected_by: claims.sub,
      updated_by: claims.sub,
    })
    .eq('id', workOrderId)
    .in('status', REJECTABLE_MAIN_STATUSES as readonly string[])
    .select(
      'id, work_order_code, title, category, priority, status, property, unit_number, due_at, description, reported_by_name, reported_by_email, created_by'
    )
    .maybeSingle<RejectedWorkOrderRow>()

  if (error) {
    return formError(undefined, raw, error.message)
  }
  if (!updated) {
    return formError(
      undefined,
      raw,
      'This work order can no longer be rejected -- it may have already moved to Done or Closed.'
    )
  }

  // Tell the creator their work order was rejected, and why.
  await notifyRequesterRejected(
    supabase,
    updated.created_by,
    claims.sub,
    actorName(claims),
    parsed.data.reason,
    await rejectedRowToWorkOrder(updated)
  )

  revalidatePath('/work-orders')
  revalidatePath('/work-orders/mine')
  revalidatePath('/work-orders/rejected')
  revalidatePath(`/work-orders/${workOrderId}`)
  return { status: 'success', message: 'Rejected.' }
}

// Adds a single note to an existing work order. Any authenticated user may
// call this. The action does not redirect so the compose box stays visible.
export async function addWorkOrderNoteAction(
  workOrderId: string,
  _prev: AuthState,
  formData: FormData
): Promise<AuthState> {
  const raw = { body: String(formData.get('body') ?? '') }
  const parsed = addWorkOrderNoteSchema.safeParse(raw)
  if (!parsed.success) {
    return formError(z4FieldErrors(parsed.error), raw)
  }

  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as
    | { sub?: string; user_role?: string }
    | undefined

  if (!claims?.sub) {
    return formError(undefined, raw, 'You must be signed in to add a note.')
  }

  const { error } = await supabase.from('work_order_notes').insert({
    work_order_id: workOrderId,
    body: parsed.data.body,
    created_by: claims.sub,
  })

  if (error) {
    return formError(undefined, raw, error.message)
  }

  revalidatePath(`/work-orders/${workOrderId}`)
  revalidatePath(`/work-orders/${workOrderId}/edit`)
  return { status: 'success', message: 'Note added.' }
}

// Emails the work order's assignee that a note the caller wrote needs their
// attention. Only the note's author may trigger it, and only when the assignee
// is someone else. The note and work order are looked up from the note id so
// the caller can't spoof either.
export async function notifyAssigneeOfNoteAction(
  noteId: string,
  _prev: AuthState,
  _formData: FormData
): Promise<AuthState> {
  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as ActorClaims | undefined

  if (!claims?.sub) {
    return formError(undefined, {}, 'You must be signed in.')
  }

  const { data: note } = await supabase
    .from('work_order_notes')
    .select('id, body, created_by, work_order_id')
    .eq('id', noteId)
    .maybeSingle<{
      id: string
      body: string
      created_by: string
      work_order_id: string
    }>()

  if (!note) return formError(undefined, {}, 'Note not found.')
  if (note.created_by !== claims.sub) {
    return formError(
      undefined,
      {},
      'Only the note author can notify the assignee.'
    )
  }

  const { data: workOrder } = await supabase
    .from('work_orders')
    .select('id, work_order_code, title, assigned_to')
    .eq('id', note.work_order_id)
    .maybeSingle<{
      id: string
      work_order_code: string
      title: string
      assigned_to: string | null
    }>()

  if (!workOrder) return formError(undefined, {}, 'Work order not found.')
  if (!workOrder.assigned_to || workOrder.assigned_to === note.created_by) {
    return formError(undefined, {}, 'There is no other assignee to notify.')
  }

  const users = await fetchAssignableUsers(supabase)
  const assignee = users.find((u) => u.user_id === workOrder.assigned_to)
  if (!assignee?.email) {
    return formError(undefined, {}, 'The assignee has no email on file.')
  }

  const { error } = await sendNoteNotificationEmail({
    to: assignee.email,
    assigneeFirstName: assignee.first_name,
    authorName: actorName(claims),
    note: note.body,
    workOrder: {
      id: workOrder.id,
      code: workOrder.work_order_code,
      title: workOrder.title,
    },
  })

  if (error) return formError(undefined, {}, error)
  return { status: 'success', message: 'Assignee notified.' }
}

// Edits a note's body. RLS restricts this to the note's author, and a trigger
// keeps every other column immutable, so only the text can change.
export async function updateWorkOrderNoteAction(
  noteId: string,
  _prev: AuthState,
  formData: FormData
): Promise<AuthState> {
  const raw = { body: String(formData.get('body') ?? '') }
  const parsed = addWorkOrderNoteSchema.safeParse(raw)
  if (!parsed.success) {
    return formError(z4FieldErrors(parsed.error), raw)
  }

  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as { sub?: string } | undefined

  if (!claims?.sub) {
    return formError(undefined, raw, 'You must be signed in to edit a note.')
  }

  const { data, error } = await supabase
    .from('work_order_notes')
    .update({ body: parsed.data.body })
    .eq('id', noteId)
    .select('work_order_id')
    .single()

  if (error) {
    return formError(undefined, raw, error.message)
  }

  revalidatePath(`/work-orders/${data.work_order_id}`)
  revalidatePath(`/work-orders/${data.work_order_id}/edit`)
  return { status: 'success', message: 'Note updated.' }
}

// Deletes a note. RLS restricts this to the note's author or an administrator.
export async function deleteWorkOrderNoteAction(
  noteId: string,
  _prev: AuthState,
  _formData: FormData
): Promise<AuthState> {
  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as { sub?: string } | undefined

  if (!claims?.sub) {
    return formError(undefined, {}, 'You must be signed in to delete a note.')
  }

  const { data, error } = await supabase
    .from('work_order_notes')
    .delete()
    .eq('id', noteId)
    .select('work_order_id')
    .single()

  if (error) {
    return formError(undefined, {}, error.message)
  }

  revalidatePath(`/work-orders/${data.work_order_id}`)
  revalidatePath(`/work-orders/${data.work_order_id}/edit`)
  return { status: 'success', message: 'Note deleted.' }
}

// Edits a recurring schedule (the template). Administrators and requesters may
// edit any schedule, mirroring the RLS update policy. The next due date
// re-anchors the series, and the generation window is widened to cover the
// largest alert so every alert can fire on time.
export async function updateRecurringWorkOrderAction(
  recurringId: string,
  _prev: AuthState,
  formData: FormData
): Promise<AuthState> {
  const reminderLeadDays = formData
    .getAll('reminderLeadDays')
    .map((v) => String(v))
  const notifyRecipients = formData
    .getAll('notifyRecipients')
    .map((v) => String(v))
    .filter((v) => v.length > 0)
  const raw = {
    title: String(formData.get('title') ?? ''),
    category: String(formData.get('category') ?? ''),
    priority: String(formData.get('priority') ?? ''),
    property: String(formData.get('property') ?? ''),
    unitNumber: String(formData.get('unitNumber') ?? ''),
    description: String(formData.get('description') ?? ''),
    provider: String(formData.get('provider') ?? ''),
    assignedTo: String(formData.get('assignedTo') ?? ''),
    frequency: String(formData.get('frequency') ?? ''),
    dueAt: String(formData.get('dueAt') ?? ''),
    reminderLeadDays,
    notifyRecipients,
    active: String(formData.get('active') ?? 'true'),
  }
  const values = {
    ...raw,
    reminderLeadDays: reminderLeadDays.join(','),
    notifyRecipients: notifyRecipients.join(','),
  }

  const parsed = updateRecurringWorkOrderSchema.safeParse(raw)
  if (!parsed.success) {
    return formError(z4FieldErrors(parsed.error), values)
  }

  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as ActorClaims | undefined

  if (!claims?.sub) {
    return formError(undefined, values, 'You must be signed in to edit a schedule.')
  }
  // Administrators may edit any schedule; requesters only ones they created.
  const role = claims.user_role
  if (role !== 'administrator' && role !== 'requester') {
    return formError(
      undefined,
      values,
      'Your role is not permitted to edit recurring schedules.'
    )
  }
  if (role === 'requester') {
    const { data: existing } = await supabase
      .from('recurring_work_orders')
      .select('created_by')
      .eq('id', recurringId)
      .maybeSingle<{ created_by: string }>()
    if (!existing) {
      return formError(undefined, values, 'Schedule not found.')
    }
    if (existing.created_by !== claims.sub) {
      return formError(
        undefined,
        values,
        'You can only edit schedules you created.'
      )
    }
  }

  const dueAt = parsed.data.dueAt
  if (!dueAt) {
    return formError(undefined, values, 'A next due date is required.')
  }

  const leadDays = parsed.data.reminderLeadDays ?? []
  const recipients = parsed.data.notifyRecipients
  const generationLeadDays = Math.max(30, ...leadDays)

  const { error } = await supabase
    .from('recurring_work_orders')
    .update({
      title: parsed.data.title,
      category: parsed.data.category,
      priority: parsed.data.priority,
      property: parsed.data.property ?? null,
      unit_number: parsed.data.unitNumber ?? null,
      description: parsed.data.description,
      provider: parsed.data.provider ?? null,
      assigned_to: parsed.data.assignedTo ?? null,
      frequency: parsed.data.frequency,
      anchor_date: dueAt.slice(0, 10),
      next_due_at: dueAt,
      reminder_lead_days: leadDays,
      reminder_recipients: recipients,
      generation_lead_days: generationLeadDays,
      active: parsed.data.active,
      updated_by: claims.sub,
    })
    .eq('id', recurringId)

  if (error) {
    return formError(undefined, values, error.message)
  }

  revalidatePath('/work-orders/recurring')
  redirect('/work-orders/recurring?view=table')
}

// Deletes a recurring schedule. Generated occurrences keep existing; their link
// is cleared by the on-delete-set-null foreign key.
export async function deleteRecurringWorkOrderAction(
  recurringId: string,
  _prev: AuthState,
  _formData: FormData
): Promise<AuthState> {
  const supabase = await createClient()
  const { data: claimsData } = await supabase.auth.getClaims()
  const claims = claimsData?.claims as
    | { sub?: string; user_role?: string }
    | undefined

  if (!claims?.sub) {
    return formError(undefined, {}, 'You must be signed in to delete a schedule.')
  }
  // Administrators may delete any schedule; requesters only ones they created.
  const role = claims.user_role
  if (role !== 'administrator' && role !== 'requester') {
    return formError(
      undefined,
      {},
      'Your role is not permitted to delete recurring schedules.'
    )
  }
  if (role === 'requester') {
    const { data: existing } = await supabase
      .from('recurring_work_orders')
      .select('created_by')
      .eq('id', recurringId)
      .maybeSingle<{ created_by: string }>()
    if (!existing) {
      return formError(undefined, {}, 'Schedule not found.')
    }
    if (existing.created_by !== claims.sub) {
      return formError(
        undefined,
        {},
        'You can only delete schedules you created.'
      )
    }
  }

  const { error } = await supabase
    .from('recurring_work_orders')
    .delete()
    .eq('id', recurringId)

  if (error) {
    return formError(undefined, {}, error.message)
  }

  revalidatePath('/work-orders/recurring')
  redirect('/work-orders/recurring?view=table')
}

function z4FieldErrors(error: {
  issues: { path: PropertyKey[]; message: string }[]
}): Record<string, string[]> {
  const result: Record<string, string[]> = {}
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? '_form')
    if (!result[key]) result[key] = []
    result[key].push(issue.message)
  }
  return result
}
