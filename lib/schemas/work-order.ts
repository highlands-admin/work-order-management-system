import { startOfToday } from 'date-fns'
import * as z from 'zod'

import { PROPERTY_KEY_PATTERN } from '@/lib/work-orders/properties'

export const WORK_ORDER_CATEGORIES = [
  'it',
  'marketing',
  'maintenance',
  'preventative_maintenance',
  'license',
  'compliance',
] as const

export type WorkOrderCategory = (typeof WORK_ORDER_CATEGORIES)[number]

export const CATEGORY_LABELS: Record<WorkOrderCategory, string> = {
  it: 'IT',
  marketing: 'Marketing',
  maintenance: 'Maintenance',
  preventative_maintenance: 'Preventative Maintenance',
  license: 'License/Permit',
  compliance: 'Compliance/Inspection',
}

// Categories ordered alphabetically by their display label, for rendering
// selectable lists (dropdowns, filters, queue sections) in the frontend.
// WORK_ORDER_CATEGORIES keeps its own order because it backs the Postgres enum.
export const WORK_ORDER_CATEGORIES_BY_LABEL: readonly WorkOrderCategory[] = [
  ...WORK_ORDER_CATEGORIES,
].sort((a, b) => CATEGORY_LABELS[a].localeCompare(CATEGORY_LABELS[b]))

export const WORK_ORDER_STATUSES = [
  'pending',
  'open',
  'in_progress',
  'on_hold',
  'done',
  'closed',
  'rejected',
] as const

export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number]

export const STATUS_LABELS: Record<WorkOrderStatus, string> = {
  pending: 'Pending',
  open: 'Open',
  in_progress: 'In Progress',
  on_hold: 'On Hold',
  done: 'Completed',
  closed: 'Closed',
  rejected: 'Rejected',
}

// Statuses an editor may move a work order between once it is approved and in
// the main table. Pending and rejected belong to the submission/approval flow,
// and assigned is not part of the editor's manual workflow.
export const MAIN_TABLE_STATUSES = [
  'open',
  'in_progress',
  'on_hold',
  'done',
  'closed',
] as const satisfies readonly WorkOrderStatus[]

// Statuses an administrator may manually reject a work order from -- e.g. one
// an admin created directly, bypassing the approval queue, that another admin
// later decides shouldn't proceed. Done and closed work is already finished,
// so it's excluded; rejecting it would have no meaningful effect.
export const REJECTABLE_MAIN_STATUSES = [
  'open',
  'in_progress',
  'on_hold',
] as const satisfies readonly WorkOrderStatus[]

// Roles whose submissions need administrator approval before joining the
// main work-order flow. Admins bypass this and create work orders directly.
export const APPROVAL_REQUIRED_ROLES = new Set(['requester'] as const)

export const rejectWorkOrderSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1, 'Provide a reason for rejection')
    .max(2000, 'Reason is too long'),
})

export type RejectWorkOrderInput = z.infer<typeof rejectWorkOrderSchema>

// Shared by every note surface, including the close dialog, which checks the
// limit on the client before it calls the Server Action.
export const NOTE_MAX_LENGTH = 10000
export const NOTE_TOO_LONG_MESSAGE = 'Note is too long (max 10,000 characters)'

// An optional note captured alongside an approval or a closure, so the actor can
// record context in the same step instead of opening the work order afterward.
// The text becomes a regular work order note, subject to the same length limit
// as addWorkOrderNoteSchema.
const inlineNoteField = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v && v.length > 0 ? v : undefined))
  .pipe(z.string().max(NOTE_MAX_LENGTH, NOTE_TOO_LONG_MESSAGE).optional())

// Approving a submission is also where the administrator picks who works it, so
// the approve form carries an optional assignee. Empty means the work order is
// approved and left unassigned.
export const approveWorkOrderSchema = z.object({
  assignedTo: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined))
    .pipe(z.uuid({ message: 'Select a valid assignee' }).optional()),
  note: inlineNoteField,
})

export type ApproveWorkOrderInput = z.infer<typeof approveWorkOrderSchema>

export const WORK_ORDER_PRIORITIES = [
  'urgent',
  'high',
  'medium',
  'low',
] as const

export type WorkOrderPriority = (typeof WORK_ORDER_PRIORITIES)[number]

export const PRIORITY_LABELS: Record<WorkOrderPriority, string> = {
  urgent: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
}

// A property (facility) key. Each organization manages its own properties in
// the properties table, so keys are validated by shape here and by a foreign
// key in the database. Display names come from lib/work-orders/properties.
export type Property = string

// Recurrence cadences for recurring work orders (inspections and licenses).
// Mirrors the recurrence_frequency enum in the database.
export const RECURRENCE_FREQUENCIES = [
  'one_time',
  'weekly',
  'monthly',
  'quarterly',
  'semiannual',
  'annual',
] as const

export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number]

export const FREQUENCY_LABELS: Record<RecurrenceFrequency, string> = {
  one_time: 'One-time',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  semiannual: 'Semi-annual',
  annual: 'Annual',
}

// Default number of days before an occurrence's due date to email a reminder.
export const DEFAULT_REMINDER_LEAD_DAYS = 14

// Calendar-style alert lead times offered when setting up a recurring schedule.
// Each value is the number of days before the due date to email an alert.
export const REMINDER_LEAD_OPTIONS = [
  { value: 1, label: '1 day before' },
  { value: 3, label: '3 days before' },
  { value: 7, label: '1 week before' },
  { value: 14, label: '2 weeks before' },
  { value: 30, label: '1 month before' },
  { value: 60, label: '2 months before' },
] as const

export const REMINDER_LEAD_LABELS: Record<number, string> = Object.fromEntries(
  REMINDER_LEAD_OPTIONS.map((o) => [o.value, o.label])
)

// Categories that can be made recurring through the form. Inspections and
// licenses are the recurring compliance work; everything else stays one-off.
export const RECURRING_CATEGORIES = new Set<WorkOrderCategory>([
  'license',
  'compliance',
])

// Marketing-specific fields. These are collected only for the 'marketing'
// category and are required when that category is selected. The 'other' values
// reveal a free-text field that captures the detail the fixed options miss.

// Condensed IT ticket sub-categories, populated only for the 'it' category.
export const IT_REQUEST_TYPES = [
  'access_identity',
  'application_support',
  'hardware',
  'network',
  'telecom',
  'security_compliance',
  'reputation_social_media',
  'vendor_licensing',
  'projects',
] as const

export type ITRequestType = (typeof IT_REQUEST_TYPES)[number]

export const IT_REQUEST_TYPE_LABELS: Record<ITRequestType, string> = {
  access_identity: 'Access & Identity',
  application_support: 'Application Support',
  hardware: 'Hardware',
  network: 'Network',
  telecom: 'Telecom',
  security_compliance: 'Security & Compliance',
  reputation_social_media: 'Reputation & Social Media',
  vendor_licensing: 'Vendor & Licensing',
  projects: 'Projects',
}

// Keys are stored on work orders and never shown, so a rename changes only the
// label: monthly_special reads as Marketing Specials and informational_flyer as
// Marketing Materials. Order matches the marketing team's list.
export const MARKETING_REQUEST_TYPES = [
  'event_flyer',
  'monthly_special',
  'informational_flyer',
  'social_media_post',
  'business_card',
  'marketing_merch',
  'stationery',
  'other',
] as const

export type MarketingRequestType = (typeof MARKETING_REQUEST_TYPES)[number]

export const MARKETING_REQUEST_TYPE_LABELS: Record<MarketingRequestType, string> = {
  event_flyer: 'Event Flyer',
  monthly_special: 'Marketing Specials',
  informational_flyer: 'Marketing Materials (brochure, tour packet, flyer for EBDs, etc.)',
  social_media_post: 'Social Media Post',
  business_card: 'Business Cards',
  marketing_merch: 'Highlands Marketing Merch',
  stationery: 'Stickers, Thank You Cards, Gift Tags, etc.',
  other: 'Other',
}

// Request types with their own question set (MARKETING_QUESTION_SETS in
// lib/work-orders/marketing-questions.ts) skip the generic marketing brief
// (event name, audience, key message, size/format): it is hidden in the form
// and skipped in validation. Their answers go in marketing_details instead.
// Keep this in step with the keys of MARKETING_QUESTION_SETS.
export const MARKETING_BRIEF_EXEMPT_REQUEST_TYPES = new Set<MarketingRequestType>(
  ['event_flyer', 'business_card']
)

export const MARKETING_TARGET_AUDIENCES = [
  'residents',
  'families',
  'potential_residents',
  'staff',
  'community_public',
  'other',
] as const

export type MarketingTargetAudience = (typeof MARKETING_TARGET_AUDIENCES)[number]

export const MARKETING_TARGET_AUDIENCE_LABELS: Record<
  MarketingTargetAudience,
  string
> = {
  residents: 'Residents',
  families: 'Families',
  potential_residents: 'Potential Residents',
  staff: 'Staff',
  community_public: 'Community / Public',
  other: 'Other',
}

export const MARKETING_SIZE_FORMATS = [
  'letter',
  'half_sheet',
  'social_media_post',
  'social_media_story',
  'email',
  'other',
] as const

export type MarketingSizeFormat = (typeof MARKETING_SIZE_FORMATS)[number]

export const MARKETING_SIZE_FORMAT_LABELS: Record<MarketingSizeFormat, string> = {
  letter: 'Letter (8.5 x 11)',
  half_sheet: 'Half Sheet',
  social_media_post: 'Social Media Post',
  social_media_story: 'Social Media Story',
  email: 'Email',
  other: 'Other',
}

// Replaces the description placeholder when the marketing category is
// selected, so requesters know what production details to include.
export const MARKETING_DESCRIPTION_PLACEHOLDER =
  'If it is an event, please list the time, location, and date of the event. It would help to know if a call to action should be included (e.g., RSVP, Call Today, Join Us, Learn More) and who the point of contact is, along with their information that should appear in this graphic.'

const trimmedOptional = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v && v.length > 0 ? v : undefined))

// Property is required for every category except IT. We let the field arrive
// as an empty string (the case when the form hides the select for IT) or as
// a property key; refinement below rejects empty for non-IT. The database
// confirms the key belongs to the caller's organization and is active.
const optionalProperty = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v && v.length > 0 ? v : undefined))
  .pipe(
    z
      .string()
      .max(48)
      .regex(PROPERTY_KEY_PATTERN, 'Choose a facility')
      .optional()
  )

// Marketing selects arrive as a possibly empty string when the field is hidden
// for non-marketing categories. Empty becomes undefined, then the enum check
// runs. The superRefine below rejects undefined for marketing work orders.
function optionalEnum<const T extends readonly [string, ...string[]]>(
  values: T
) {
  return z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined))
    .pipe(z.enum(values).optional())
}

// Marketing multi-selects arrive as an array (possibly empty) from the checkbox
// group. Empty becomes undefined so the superRefine below can require at least
// one value for marketing work orders.
function optionalEnumArray<const T extends readonly [string, ...string[]]>(
  values: T
) {
  return z
    .array(z.enum(values))
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined))
}

const baseWorkOrderFields = {
  title: z
    .string()
    .trim()
    .min(1, 'Title is required')
    .max(120, 'Title is too long'),
  category: z.enum(WORK_ORDER_CATEGORIES, { message: 'Select a category' }),
  priority: z.enum(WORK_ORDER_PRIORITIES, { message: 'Select a priority' }),
  property: optionalProperty,
  unitNumber: trimmedOptional.pipe(
    z.string().max(40, 'Keep the apartment or area under 40 characters').optional()
  ),
  dueAt: trimmedOptional.pipe(
    z.iso.datetime({ offset: true, message: 'Enter a valid date and time' }).optional()
  ),
  description: z
    .string()
    .trim()
    .min(1, 'Description is required')
    .max(5000, 'Description is too long'),
  assignedTo: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined))
    .pipe(z.uuid({ message: 'Select a valid assignee' }).optional()),
  // Extra users who get in-app notifications for every update, like the
  // assignee. Arrives as repeated form fields; deduped, empty by default.
  notifyRecipients: z
    .array(z.uuid({ message: 'Select valid recipients' }))
    .optional()
    .transform((v) => Array.from(new Set(v ?? []))),
  reportedByName: trimmedOptional.pipe(z.string().max(100).optional()),
  reportedByEmail: trimmedOptional.pipe(
    z.email('Enter a valid email address').optional()
  ),
  reportedByPhone: trimmedOptional.pipe(z.string().max(30).optional()),
  provider: trimmedOptional.pipe(z.string().max(200).optional()),
  itRequestType: optionalEnum(IT_REQUEST_TYPES),
  marketingRequestType: optionalEnum(MARKETING_REQUEST_TYPES),
  marketingRequestTypeOther: trimmedOptional.pipe(z.string().max(200).optional()),
  marketingEventName: trimmedOptional.pipe(z.string().max(200).optional()),
  marketingTargetAudience: optionalEnumArray(MARKETING_TARGET_AUDIENCES),
  marketingTargetAudienceOther: trimmedOptional.pipe(
    z.string().max(200).optional()
  ),
  marketingKeyMessage: trimmedOptional.pipe(z.string().max(2000).optional()),
  marketingSizeFormat: optionalEnumArray(MARKETING_SIZE_FORMATS),
  marketingSizeFormatOther: trimmedOptional.pipe(z.string().max(200).optional()),
}

function requirePropertyUnlessIT<
  T extends { category: WorkOrderCategory; property?: Property }
>(data: T, ctx: z.RefinementCtx) {
  if (data.category !== 'it' && !data.property) {
    ctx.addIssue({
      code: 'custom',
      path: ['property'],
      message: 'Select a facility',
    })
  }
}

// Marketing work orders require their extra fields. The 'other' free-text
// detail is required only when the matching 'other' option is chosen, so a
// non-marketing work order that happens to carry stray marketing values still
// validates.
function requireMarketingFields<
  T extends {
    category: WorkOrderCategory
    marketingRequestType?: MarketingRequestType
    marketingRequestTypeOther?: string
    marketingEventName?: string
    marketingTargetAudience?: MarketingTargetAudience[]
    marketingTargetAudienceOther?: string
    marketingKeyMessage?: string
    marketingSizeFormat?: MarketingSizeFormat[]
    marketingSizeFormatOther?: string
  }
>(data: T, ctx: z.RefinementCtx) {
  if (data.category === 'marketing') {
    if (!data.marketingRequestType) {
      ctx.addIssue({
        code: 'custom',
        path: ['marketingRequestType'],
        message: 'Select a type of request',
      })
    }

    // Types with their own question set skip the brief; the rest require it.
    const needsBrief =
      !data.marketingRequestType ||
      !MARKETING_BRIEF_EXEMPT_REQUEST_TYPES.has(data.marketingRequestType)

    if (needsBrief) {
      if (!data.marketingEventName) {
        ctx.addIssue({
          code: 'custom',
          path: ['marketingEventName'],
          message: 'Enter a name or title (or NA)',
        })
      }
      if (!data.marketingTargetAudience) {
        ctx.addIssue({
          code: 'custom',
          path: ['marketingTargetAudience'],
          message: 'Select at least one audience',
        })
      }
      if (!data.marketingKeyMessage) {
        ctx.addIssue({
          code: 'custom',
          path: ['marketingKeyMessage'],
          message: 'Enter the key message or theme',
        })
      }
      if (!data.marketingSizeFormat) {
        ctx.addIssue({
          code: 'custom',
          path: ['marketingSizeFormat'],
          message: 'Select a size or format',
        })
      }
    }
  }

  if (data.marketingRequestType === 'other' && !data.marketingRequestTypeOther) {
    ctx.addIssue({
      code: 'custom',
      path: ['marketingRequestTypeOther'],
      message: 'Describe the type of request',
    })
  }
  if (
    data.marketingTargetAudience?.includes('other') &&
    !data.marketingTargetAudienceOther
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['marketingTargetAudienceOther'],
      message: 'Describe the other audience',
    })
  }
  if (
    data.marketingSizeFormat?.includes('other') &&
    !data.marketingSizeFormatOther
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['marketingSizeFormatOther'],
      message: 'Describe the size or format',
    })
  }
}

// Recurrence is optional. When a frequency is chosen the work order is filed as
// a recurring order: a template is created and its first occurrence is filed
// immediately. The due date doubles as the first occurrence's date, so it is
// required once a frequency is set.
const recurrenceFields = {
  frequency: optionalEnum(RECURRENCE_FREQUENCIES),
  // Calendar-style alerts: zero or more lead times (days before due), deduped.
  // The alerts are emailed to the work order's Recipients (notifyRecipients).
  reminderLeadDays: z
    .array(z.coerce.number().int().min(0).max(365))
    .optional()
    .transform((v) => (v && v.length > 0 ? Array.from(new Set(v)) : undefined)),
}

function requireRecurrenceAnchor<
  T extends { frequency?: RecurrenceFrequency; dueAt?: string }
>(data: T, ctx: z.RefinementCtx) {
  if (data.frequency && !data.dueAt) {
    ctx.addIssue({
      code: 'custom',
      path: ['dueAt'],
      message: 'A first due date is required for recurring work orders',
    })
  }
}

// Backstop for the date picker's disablePast restriction -- a new work order
// has no pre-existing due date to protect, so this can reject outright.
// Editing an existing work order deliberately skips this: an already-overdue
// due date must stay saveable when some other field changes.
// A bare apartment or room number: "101", "Room 101", "Apt #12B", "Unit 3-4".
const ROOM_ONLY_TITLE =
  /^(?:(?:room|rm|apt|apartment|unit|suite|ste)\.?\s*)?#?\s*\d+[a-z]?(?:\s*[-/]\s*\d+[a-z]?)?$/i

// New Maintenance work orders need a title that says what is wrong, so the list
// is readable without opening each one. Titles like "101" or "Door" are
// rejected; the apartment has its own field. Other categories (IT, marketing,
// licenses) keep free-form titles. Applied on create only, so editing an older
// work order with a short title does not block an unrelated change.
//
// Shared by the server schema and the form's first step, so a bad title is
// caught before the requester moves on. Returns the message, or null when the
// title is fine.
export function descriptiveTitleError(
  title: string,
  category: string
): string | null {
  if (category !== 'maintenance') return null
  const trimmed = title.trim()
  if (ROOM_ONLY_TITLE.test(trimmed)) {
    return 'That looks like an apartment number. Put it in Apartment Number/Area, and describe the problem here, e.g. "Ceiling leak above bed".'
  }
  const words = trimmed.split(/\s+/).filter((w) => /\p{L}/u.test(w))
  if (words.length < 2) {
    return 'Describe the problem in at least two words, e.g. "PTAC not cooling" instead of "PTAC".'
  }
  return null
}

function requireDescriptiveTitle<
  T extends { title: string; category: WorkOrderCategory },
>(data: T, ctx: z.RefinementCtx) {
  const message = descriptiveTitleError(data.title, data.category)
  if (message) ctx.addIssue({ code: 'custom', message, path: ['title'] })
}

// New Maintenance work orders must say where the problem is: an apartment
// ("B30") or a common area ("Kitchen"). Shared by the server schema and the
// form's Location step. Create only, like the title rule.
export function unitRequiredError(
  unitNumber: string | undefined,
  category: string
): string | null {
  if (category !== 'maintenance') return null
  return unitNumber?.trim()
    ? null
    : 'Enter the apartment or area, e.g. "B30" or "Kitchen"'
}

function requireUnitForMaintenance<
  T extends { unitNumber?: string; category: WorkOrderCategory },
>(data: T, ctx: z.RefinementCtx) {
  const message = unitRequiredError(data.unitNumber, data.category)
  if (message) ctx.addIssue({ code: 'custom', message, path: ['unitNumber'] })
}

function requireFutureDueDate<T extends { dueAt?: string }>(
  data: T,
  ctx: z.RefinementCtx
) {
  if (data.dueAt && new Date(data.dueAt) < startOfToday()) {
    ctx.addIssue({
      code: 'custom',
      path: ['dueAt'],
      message: 'Due date cannot be in the past',
    })
  }
}

export const createWorkOrderSchema = z
  .object({ ...baseWorkOrderFields, ...recurrenceFields })
  .superRefine(requireDescriptiveTitle)
  .superRefine(requireUnitForMaintenance)
  .superRefine(requirePropertyUnlessIT)
  .superRefine(requireMarketingFields)
  .superRefine(requireRecurrenceAnchor)
  .superRefine(requireFutureDueDate)

export type CreateWorkOrderInput = z.infer<typeof createWorkOrderSchema>

// The Validated By field: an optional user id, shaped like the assignee field
// so the same dropdown of users populates it.
const validatedByField = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v && v.length > 0 ? v : undefined))
  .pipe(z.uuid({ message: 'Select who validated this work order' }).optional())

// Editors (admin / requester) may change any field, including status,
// resolution, and the validator. Inputs share the create shape (assignee
// included, which is optional); status, resolution, and validatedBy are
// appended.
export const updateWorkOrderSchema = z
  .object({
    ...baseWorkOrderFields,
    status: z.enum(WORK_ORDER_STATUSES, { message: 'Select a status' }),
    resolution: trimmedOptional.pipe(z.string().max(5000).optional()),
    validatedBy: validatedByField,
  })
  .superRefine(requirePropertyUnlessIT)
  .superRefine(requireMarketingFields)
  .superRefine(requireResolutionOnDone)
  .superRefine(requireResolutionOnClosed)
  .superRefine(requireValidatedByOnClosed)

export type UpdateWorkOrderInput = z.infer<typeof updateWorkOrderSchema>

// Editing a recurring schedule (the template). Covers the schedule's own fields
// plus its cadence, alerts, recipients, and active state. dueAt is the next
// occurrence's date and is required.
export const updateRecurringWorkOrderSchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(120, 'Title is too long'),
    category: z.enum(WORK_ORDER_CATEGORIES, { message: 'Select a category' }),
    priority: z.enum(WORK_ORDER_PRIORITIES, { message: 'Select a priority' }),
    property: optionalProperty,
    unitNumber: trimmedOptional.pipe(
    z.string().max(40, 'Keep the apartment or area under 40 characters').optional()
  ),
    description: z
      .string()
      .trim()
      .min(1, 'Description is required')
      .max(5000, 'Description is too long'),
    provider: trimmedOptional.pipe(z.string().max(200).optional()),
    assignedTo: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v && v.length > 0 ? v : undefined))
      .pipe(z.uuid({ message: 'Select a valid assignee' }).optional()),
    frequency: z.enum(RECURRENCE_FREQUENCIES, { message: 'Select a frequency' }),
    dueAt: trimmedOptional.pipe(
      z.iso.datetime({ offset: true, message: 'Enter a valid date and time' }).optional()
    ),
    reminderLeadDays: z
      .array(z.coerce.number().int().min(0).max(365))
      .optional()
      .transform((v) => (v && v.length > 0 ? Array.from(new Set(v)) : undefined)),
    // The work order's Recipients: notified in-app on each occurrence and
    // emailed the reminders. Stored on the template as reminder_recipients.
    notifyRecipients: z
      .array(z.uuid({ message: 'Select valid recipients' }))
      .optional()
      .transform((v) => Array.from(new Set(v ?? []))),
    active: z
      .string()
      .optional()
      .transform((v) => v === 'true'),
  })
  .superRefine(requirePropertyUnlessIT)
  .superRefine((data, ctx) => {
    if (!data.dueAt) {
      ctx.addIssue({
        code: 'custom',
        path: ['dueAt'],
        message: 'A next due date is required',
      })
    }
  })

export type UpdateRecurringWorkOrderInput = z.infer<
  typeof updateRecurringWorkOrderSchema
>

// Marking a work order Done requires a resolution describing how it was
// completed. Shared by the two status-change paths below.
function requireResolutionOnDone<
  T extends { status: WorkOrderStatus; resolution?: string }
>(data: T, ctx: z.RefinementCtx) {
  if (data.status === 'done' && !data.resolution) {
    ctx.addIssue({
      code: 'custom',
      path: ['resolution'],
      message: 'A resolution is required to mark a work order done.',
    })
  }
}

// Closing a work order requires recording who validated the completed work.
function requireValidatedByOnClosed<
  T extends { status: WorkOrderStatus; validatedBy?: string }
>(data: T, ctx: z.RefinementCtx) {
  if (data.status === 'closed' && !data.validatedBy) {
    ctx.addIssue({
      code: 'custom',
      path: ['validatedBy'],
      message: 'Select who validated this work order to close it.',
    })
  }
}

// Closing also requires a resolution. Used where the resolution is entered on
// the same form (the full edit form). The imperative status paths check the
// existing resolution in the action instead, since a done work order already
// has one.
function requireResolutionOnClosed<
  T extends { status: WorkOrderStatus; resolution?: string }
>(data: T, ctx: z.RefinementCtx) {
  if (data.status === 'closed' && !data.resolution) {
    ctx.addIssue({
      code: 'custom',
      path: ['resolution'],
      message: 'A resolution is required to close a work order.',
    })
  }
}

// Status-only transitions for technicians and inspectors. The action checks the
// caller's role against the target status; RLS and a trigger enforce the same
// rules at the database boundary. A resolution is required (and permitted) when
// a technician completes the work (in_progress -> done).
export const transitionStatusSchema = z
  .object({
    status: z.enum(WORK_ORDER_STATUSES, { message: 'Select a status' }),
    resolution: trimmedOptional.pipe(z.string().max(5000).optional()),
    validatedBy: validatedByField,
    note: inlineNoteField,
  })
  .superRefine(requireResolutionOnDone)
  .superRefine(requireValidatedByOnClosed)

export type TransitionStatusInput = z.infer<typeof transitionStatusSchema>

// Inline status change from the detail page and kanban board: admins, assignees,
// and creators move an approved work order between the main workflow statuses.
// Moving to Done requires a resolution; moving to Closed requires a validator
// (and a resolution, which the action supplies from the existing row when the
// work order is already Done).
export const changeStatusSchema = z
  .object({
    status: z.enum(MAIN_TABLE_STATUSES, { message: 'Select a status' }),
    resolution: trimmedOptional.pipe(z.string().max(5000).optional()),
    validatedBy: validatedByField,
    note: inlineNoteField,
  })
  .superRefine(requireResolutionOnDone)
  .superRefine(requireValidatedByOnClosed)

// Inline priority change from the detail page: administrators only.
export const changePrioritySchema = z.object({
  priority: z.enum(WORK_ORDER_PRIORITIES, { message: 'Choose a valid priority.' }),
})

export const addWorkOrderNoteSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, 'Note cannot be empty')
    .max(NOTE_MAX_LENGTH, NOTE_TOO_LONG_MESSAGE),
})

export type AddWorkOrderNoteInput = z.infer<typeof addWorkOrderNoteSchema>
