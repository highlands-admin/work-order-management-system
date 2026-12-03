// Request-type-specific questions for marketing work orders.
//
// Each marketing request type that has its own question set skips the generic
// marketing brief (event name, audience, key message, size/format) and asks the
// questions below instead. The answers are stored together in
// work_orders.marketing_details as a flat JSON object keyed by question key, so
// a new question set needs no database change. Request types without a set keep
// the generic brief.
//
// The sets mirror the Google Forms the marketing team designed for each request
// type. Form fields are named "md_<key>"; a choice question with an "other"
// option carries its free text in "md_<key>_other".
//
// This module is pure (no React, no server code) so the new work order form,
// the edit form, the server actions, and the detail page all validate and read
// answers the same way.

import type { MarketingRequestType } from '@/lib/schemas/work-order'

export type ChoiceOption = { value: string; label: string }

type BaseQuestion = {
  key: string
  label: string
  help?: string
  required: boolean
  // Shown (and validated) only when another choice question has this answer.
  showIf?: { key: string; equals: string }
}

export type MarketingQuestion =
  | (BaseQuestion & {
      kind: 'text' | 'textarea' | 'email' | 'tel'
      placeholder?: string
      maxLength?: number
    })
  | (BaseQuestion & { kind: 'date' | 'time' })
  | (BaseQuestion & {
      // radio: pick one. checkbox: pick any. An option valued "other" reveals
      // a required free-text box.
      kind: 'radio' | 'checkbox'
      options: ChoiceOption[]
      otherLabel?: string
    })

export type MarketingQuestionSet = {
  // Shown above the questions.
  intro?: string
  questions: MarketingQuestion[]
}

export type MarketingDetails = Record<string, string | string[]>

const YES_NO: ChoiceOption[] = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
]

const EVENT_FLYER: MarketingQuestionSet = {
  questions: [
    {
      key: 'event_name',
      kind: 'text',
      label: 'Name of event',
      help: "Ex: Spring Fling, Chili Cook-Off, Monster Mash Costume Party, Mother's Day Garden ParTEA",
      required: true,
      maxLength: 200,
    },
    { key: 'event_date', kind: 'date', label: 'Date of event', required: true },
    { key: 'event_time', kind: 'time', label: 'Time of event', required: true },
    {
      key: 'event_address',
      kind: 'text',
      label: 'Address for event',
      help: 'Street, city, state, and zip code',
      required: true,
      maxLength: 300,
    },
    {
      key: 'contact_needed',
      kind: 'radio',
      label: 'Do you need someone listed for others to contact?',
      required: true,
      options: YES_NO,
    },
    {
      key: 'contact_details',
      kind: 'text',
      label: 'Contact to list on the flyer',
      help: 'Full name, and phone number and/or email',
      required: true,
      maxLength: 300,
      showIf: { key: 'contact_needed', equals: 'yes' },
    },
    {
      key: 'rsvp_required',
      kind: 'radio',
      label: 'Do you require RSVP?',
      required: true,
      options: YES_NO,
    },
    {
      key: 'rsvp_deadline',
      kind: 'date',
      label: 'RSVP deadline',
      required: false,
      showIf: { key: 'rsvp_required', equals: 'yes' },
    },
    {
      key: 'rsvp_contact',
      kind: 'radio',
      label: 'RSVP contact',
      required: true,
      showIf: { key: 'rsvp_required', equals: 'yes' },
      options: [
        { value: 'same', label: 'Same as the contact above' },
        { value: 'other', label: 'Someone else' },
      ],
      otherLabel: 'RSVP contact: full name, and phone number and/or email',
    },
    {
      key: 'target_audience',
      kind: 'checkbox',
      label: 'Target audience',
      help: 'Select all that apply.',
      required: true,
      options: [
        { value: 'residents', label: 'Residents' },
        { value: 'families', label: 'Families' },
        { value: 'potential_residents', label: 'Potential Residents' },
        { value: 'community_public', label: 'Local Community / Public' },
        { value: 'staff', label: 'Staff' },
        { value: 'potential_staff', label: 'Potential Staff' },
        { value: 'other', label: 'Other' },
      ],
      otherLabel: 'Other audience',
    },
    {
      key: 'event_theme',
      kind: 'radio',
      label: 'Event theme',
      help: 'Choosing a theme does not mean the flyer will skip Highlands branding. The theme is taken into account when designing the flyer.',
      required: true,
      options: [
        { value: 'highlands', label: 'No theme (Highlands)' },
        { value: 'other', label: 'Yes, it has a theme' },
      ],
      otherLabel: 'Describe the theme',
    },
    {
      key: 'event_highlights',
      kind: 'textarea',
      label: 'Event highlights',
      help: 'What should guests expect? Ex: games, prizes, face painting, live music, raffles, bounce houses, food (or be more specific: full dinner menu, popcorn, cotton candy, hot dogs, candy apples, snow cones, fresh squeezed lemonade).',
      required: true,
      maxLength: 2000,
    },
    {
      key: 'printing',
      kind: 'checkbox',
      label: 'Will you be printing this?',
      help: 'If yes, select the option that best fits your needs.',
      required: true,
      options: [
        { value: 'full_portrait', label: 'Yes, full sheet (8.5 x 11 portrait)' },
        { value: 'full_landscape', label: 'Yes, full sheet (11 x 8.5 landscape)' },
        { value: 'half_sheet', label: 'Yes, half sheet (2 flyers on 1 full sheet)' },
        { value: 'quarter_sheet', label: 'Yes, quarter sheet (4 flyers on 1 full sheet)' },
        { value: 'no', label: 'No' },
        { value: 'other', label: 'Other' },
      ],
      otherLabel: 'Other printing need',
    },
    {
      key: 'facebook',
      kind: 'radio',
      label: 'Is this going on Facebook?',
      required: true,
      options: YES_NO,
    },
    {
      key: 'emailing',
      kind: 'radio',
      label: 'Will you be emailing this?',
      required: true,
      options: YES_NO,
    },
    {
      key: 'marketing_hype',
      kind: 'radio',
      label: 'Do you want marketing hype?',
      help: 'Teasers like "Save the Date" or "Coming Soon" build excitement before an event. They usually go out or get posted about 2 weeks before the invitations.',
      required: true,
      options: YES_NO,
    },
    {
      key: 'key_message',
      kind: 'textarea',
      label: 'Key message or goal',
      help: 'What is the purpose of this event? A short description helps add extra detail to the flyer. Ex: to show appreciation to staff, residents, families, or referrals with a BINGO night; to give back to our community.',
      required: true,
      maxLength: 2000,
    },
    {
      key: 'additional_info',
      kind: 'textarea',
      label: 'Additional information',
      help: 'List any specific details the designer should know when designing your flyer.',
      required: true,
      maxLength: 2000,
    },
  ],
}

const BUSINESS_CARD: MarketingQuestionSet = {
  intro:
    'Cards are printed exactly as entered. Double check every detail for mistakes.',
  questions: [
    {
      key: 'name_title',
      kind: 'text',
      label: 'Name and job title',
      help: 'Full name (first and last), any credentials, and job title. Ex: Jane Smith, RN, Executive Director',
      required: true,
      maxLength: 200,
    },
    {
      key: 'mobile_number',
      kind: 'tel',
      label: 'Mobile number',
      required: true,
      maxLength: 40,
    },
    {
      key: 'facility_number',
      kind: 'tel',
      label: 'Facility number',
      required: true,
      maxLength: 40,
    },
    {
      key: 'fax_number',
      kind: 'tel',
      label: 'Fax number',
      required: true,
      maxLength: 40,
    },
    {
      key: 'email',
      kind: 'email',
      label: 'Your Highlands email',
      required: true,
      maxLength: 200,
    },
    {
      key: 'facility_address',
      kind: 'text',
      label: 'Facility address',
      help: 'Ex: 101 Highlands Ln, City, GA 31234',
      required: true,
      maxLength: 300,
    },
  ],
}

export const MARKETING_QUESTION_SETS: Partial<
  Record<MarketingRequestType, MarketingQuestionSet>
> = {
  event_flyer: EVENT_FLYER,
  business_card: BUSINESS_CARD,
}

export function marketingQuestionSet(
  requestType: string | null | undefined
): MarketingQuestionSet | null {
  if (!requestType) return null
  return MARKETING_QUESTION_SETS[requestType as MarketingRequestType] ?? null
}

export function fieldName(key: string): string {
  return `md_${key}`
}

export function otherFieldName(key: string): string {
  return `md_${key}_other`
}

function isChoice(
  q: MarketingQuestion
): q is Extract<MarketingQuestion, { kind: 'radio' | 'checkbox' }> {
  return q.kind === 'radio' || q.kind === 'checkbox'
}

// Raw answers as typed, keyed by form field name ("md_..."). Checkbox answers
// are arrays; everything else is a string.
export type MarketingAnswers = Record<string, string | string[]>

// Collect every md_* field from a submitted form. Works with a server action's
// FormData and with the client form's FormData alike.
export function readMarketingAnswers(formData: FormData): MarketingAnswers {
  const answers: MarketingAnswers = {}
  for (const [name, value] of formData.entries()) {
    if (!name.startsWith('md_') || typeof value !== 'string') continue
    const prev = answers[name]
    if (prev === undefined) answers[name] = value
    else answers[name] = Array.isArray(prev) ? [...prev, value] : [prev, value]
  }
  return answers
}

// AuthState.values is a flat string map, so multi-value answers are echoed
// comma-joined, matching how the form draft stores them.
export function echoMarketingAnswers(
  answers: MarketingAnswers
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(answers)) {
    out[name] = Array.isArray(value) ? value.join(',') : value
  }
  return out
}

function asList(value: string | string[] | undefined): string[] {
  if (value === undefined) return []
  return (Array.isArray(value) ? value : [value])
    .map((v) => v.trim())
    .filter((v) => v.length > 0)
}

function asText(value: string | string[] | undefined): string {
  if (value === undefined) return ''
  return (Array.isArray(value) ? value.join(', ') : value).trim()
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// Whether a question applies given the answers so far. A question whose
// condition is not met is skipped: not validated and not stored.
export function isQuestionShown(
  q: MarketingQuestion,
  choices: Record<string, string[]>
): boolean {
  if (!q.showIf) return true
  return (choices[q.showIf.key] ?? []).includes(q.showIf.equals)
}

export type MarketingDetailsResult = {
  details: MarketingDetails
  // Keyed by form field name, ready to merge into fieldErrors.
  errors: Record<string, string>
}

// Validate the answers for a request type's question set and build the object
// stored in marketing_details. Values for hidden questions, unknown options,
// and unknown fields are dropped.
export function validateMarketingAnswers(
  set: MarketingQuestionSet,
  answers: MarketingAnswers
): MarketingDetailsResult {
  const details: MarketingDetails = {}
  const errors: Record<string, string> = {}

  // Choice answers drive conditions, so resolve them first.
  const choices: Record<string, string[]> = {}
  for (const q of set.questions) {
    if (!isChoice(q)) continue
    const allowed = new Set(q.options.map((o) => o.value))
    const picked = asList(answers[fieldName(q.key)]).filter((v) =>
      allowed.has(v)
    )
    choices[q.key] = q.kind === 'radio' ? picked.slice(0, 1) : picked
  }

  for (const q of set.questions) {
    if (!isQuestionShown(q, choices)) continue
    const name = fieldName(q.key)

    if (isChoice(q)) {
      const picked = choices[q.key]
      if (picked.length === 0) {
        if (q.required) {
          errors[name] =
            q.kind === 'radio' ? 'Choose an answer' : 'Select at least one'
        }
        continue
      }
      details[q.key] = q.kind === 'radio' ? picked[0] : picked
      if (picked.includes('other')) {
        const other = asText(answers[otherFieldName(q.key)])
        if (!other) {
          errors[otherFieldName(q.key)] = 'Add the details'
        } else if (other.length > 300) {
          errors[otherFieldName(q.key)] = 'Keep this under 300 characters'
        } else {
          details[`${q.key}_other`] = other
        }
      }
      continue
    }

    const text = asText(answers[name])
    if (!text) {
      if (q.required) errors[name] = 'This answer is required'
      continue
    }

    if (q.kind === 'date' && !DATE_PATTERN.test(text)) {
      errors[name] = 'Enter a valid date'
      continue
    }
    if (q.kind === 'time' && !TIME_PATTERN.test(text)) {
      errors[name] = 'Enter a valid time'
      continue
    }
    if (q.kind === 'email' && !EMAIL_PATTERN.test(text)) {
      errors[name] = 'Enter a valid email address'
      continue
    }
    const max = 'maxLength' in q && q.maxLength ? q.maxLength : 2000
    if (text.length > max) {
      errors[name] = `Keep this under ${max} characters`
      continue
    }
    details[q.key] = text
  }

  return { details, errors }
}

// Turn stored details back into the answers the form fields read, keyed by
// form field name.
export function detailsToAnswers(
  details: MarketingDetails | null | undefined
): MarketingAnswers {
  const answers: MarketingAnswers = {}
  if (!details) return answers
  for (const [key, value] of Object.entries(details)) {
    if (key.endsWith('_other')) {
      answers[otherFieldName(key.slice(0, -'_other'.length))] = value
    } else {
      answers[fieldName(key)] = value
    }
  }
  return answers
}

function formatDate(value: string): string {
  if (!DATE_PATTERN.test(value)) return value
  const [y, m, d] = value.split('-').map(Number)
  // Noon UTC keeps the calendar day stable in every time zone.
  const date = new Date(Date.UTC(y, m - 1, d, 12))
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

function formatTime(value: string): string {
  if (!TIME_PATTERN.test(value)) return value
  const [h, m] = value.split(':').map(Number)
  const suffix = h >= 12 ? 'PM' : 'AM'
  const hour = h % 12 === 0 ? 12 : h % 12
  return `${hour}:${String(m).padStart(2, '0')} ${suffix}`
}

export type MarketingDetailRow = { key: string; label: string; value: string; long: boolean }

// Rows for the work order page: each answered question with its label and a
// readable answer, in question order.
export function marketingDetailRows(
  requestType: string | null | undefined,
  details: MarketingDetails | null | undefined
): MarketingDetailRow[] {
  const set = marketingQuestionSet(requestType)
  if (!set || !details) return []
  const rows: MarketingDetailRow[] = []
  for (const q of set.questions) {
    const value = details[q.key]
    if (value === undefined) continue
    let text: string
    if (isChoice(q)) {
      const other = details[`${q.key}_other`]
      text = asList(value)
        .map((v) =>
          v === 'other' && typeof other === 'string'
            ? other
            : (q.options.find((o) => o.value === v)?.label ?? v)
        )
        .join(', ')
    } else if (q.kind === 'date') {
      text = formatDate(asText(value))
    } else if (q.kind === 'time') {
      text = formatTime(asText(value))
    } else {
      text = asText(value)
    }
    rows.push({ key: q.key, label: q.label, value: text, long: q.kind === 'textarea' })
  }
  return rows
}
