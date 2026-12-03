'use client'

import { useState } from 'react'

import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import {
  MARKETING_REQUEST_TYPES,
  MARKETING_REQUEST_TYPE_LABELS,
  MARKETING_SIZE_FORMATS,
  MARKETING_SIZE_FORMAT_LABELS,
  MARKETING_TARGET_AUDIENCES,
  MARKETING_TARGET_AUDIENCE_LABELS,
} from '@/lib/schemas/work-order'
import {
  detailsToAnswers,
  fieldName,
  isQuestionShown,
  marketingQuestionSet,
  otherFieldName,
  type MarketingAnswers,
  type MarketingDetails,
  type MarketingQuestion,
  type MarketingQuestionSet,
} from '@/lib/work-orders/marketing-questions'

import type { AuthState } from '../(auth)/auth-state'

export type MarketingDefaults = {
  requestType: string
  requestTypeOther: string
  eventName: string
  targetAudience: string[]
  targetAudienceOther: string
  keyMessage: string
  sizeFormat: string[]
  sizeFormatOther: string
  // Answers to the request type's own question set, if it has one.
  details: MarketingDetails
}

export const emptyMarketingDefaults: MarketingDefaults = {
  requestType: '',
  requestTypeOther: '',
  eventName: '',
  targetAudience: [],
  targetAudienceOther: '',
  keyMessage: '',
  sizeFormat: [],
  sizeFormatOther: '',
  details: {},
}

// AuthState echoes multi-selects back as a comma-joined string. Split the named
// field, dropping empties, so the checkbox group rehydrates after a failed
// submit.
function multiFromState(
  state: AuthState,
  key: 'marketingTargetAudience' | 'marketingSizeFormat',
  fallback: string[]
): string[] {
  const value = state.values?.[key]
  if (value === undefined) return fallback
  return value.split(',').filter((v) => v.length > 0)
}

export function MarketingFields({
  state,
  defaults,
  markEdited,
  getError,
}: {
  state: AuthState
  defaults: MarketingDefaults
  markEdited: (name: string) => void
  getError: (name: string) => string | undefined
}) {
  // Selects and checkboxes must be controlled so the 'other' free-text fields
  // can toggle and so the values survive a failed submission. Reset to the
  // latest server values whenever a new action state arrives, matching the
  // pattern used by the parent forms.
  const [storedState, setStoredState] = useState(state)
  const [requestType, setRequestType] = useState<string>(
    state.values?.marketingRequestType ?? defaults.requestType
  )
  const [audience, setAudience] = useState<string[]>(
    multiFromState(state, 'marketingTargetAudience', defaults.targetAudience)
  )
  const [sizeFormats, setSizeFormats] = useState<string[]>(
    multiFromState(state, 'marketingSizeFormat', defaults.sizeFormat)
  )
  if (storedState !== state) {
    setStoredState(state)
    setRequestType(state.values?.marketingRequestType ?? defaults.requestType)
    setAudience(
      multiFromState(state, 'marketingTargetAudience', defaults.targetAudience)
    )
    setSizeFormats(
      multiFromState(state, 'marketingSizeFormat', defaults.sizeFormat)
    )
  }

  const requestTypeError = getError('marketingRequestType')
  const requestTypeOtherError = getError('marketingRequestTypeOther')
  const eventNameError = getError('marketingEventName')
  const audienceError = getError('marketingTargetAudience')
  const audienceOtherError = getError('marketingTargetAudienceOther')
  const keyMessageError = getError('marketingKeyMessage')
  const sizeFormatError = getError('marketingSizeFormat')
  const sizeFormatOtherError = getError('marketingSizeFormatOther')

  function toggleAudience(value: string, checked: boolean) {
    setAudience((prev) =>
      checked ? [...prev, value] : prev.filter((v) => v !== value)
    )
    markEdited('marketingTargetAudience')
  }

  function toggleSizeFormat(value: string, checked: boolean) {
    setSizeFormats((prev) =>
      checked ? [...prev, value] : prev.filter((v) => v !== value)
    )
    markEdited('marketingSizeFormat')
  }

  // Request types with their own question set (event flyers, business cards)
  // ask it in place of the generic brief. The brief inputs are unmounted, so
  // their values are not submitted and the server skips validating them.
  const questionSet = marketingQuestionSet(requestType)

  return (
    <FieldGroup className="flex flex-col gap-5">
      <Field data-invalid={requestTypeError ? 'true' : undefined}>
        <FieldLabel htmlFor="marketingRequestType">
          Type of request <Required />
        </FieldLabel>
        <Select
          name="marketingRequestType"
          items={MARKETING_REQUEST_TYPE_LABELS}
          value={requestType}
          onValueChange={(v) => {
            setRequestType(typeof v === 'string' ? v : '')
            markEdited('marketingRequestType')
          }}
        >
          <SelectTrigger
            id="marketingRequestType"
            className="w-full sm:max-w-sm"
            aria-invalid={requestTypeError ? true : undefined}
          >
            <SelectValue placeholder="Select a type of request" />
          </SelectTrigger>
          <SelectContent>
            {MARKETING_REQUEST_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {MARKETING_REQUEST_TYPE_LABELS[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldError>{requestTypeError}</FieldError>
      </Field>

      {requestType === 'other' ? (
        <Field data-invalid={requestTypeOtherError ? 'true' : undefined}>
          <FieldLabel htmlFor="marketingRequestTypeOther">
            Other type of request <Required />
          </FieldLabel>
          <Input
            id="marketingRequestTypeOther"
            name="marketingRequestTypeOther"
            autoComplete="off"
            defaultValue={
              state.values?.marketingRequestTypeOther ??
              defaults.requestTypeOther
            }
            onChange={() => markEdited('marketingRequestTypeOther')}
            aria-invalid={requestTypeOtherError ? true : undefined}
            placeholder="Describe the type of request"
          />
          <FieldError>{requestTypeOtherError}</FieldError>
        </Field>
      ) : null}

      {!requestType ? (
        // Nothing below the type until one is picked, so the questions shown
        // always match the request type.
        <p className="text-sm text-muted-foreground">
          Choose a type of request to see its questions.
        </p>
      ) : questionSet ? (
        <QuestionSetFields
          // Remount when the type changes so each set starts from its own
          // saved answers.
          key={requestType}
          set={questionSet}
          state={state}
          defaults={detailsToAnswers(defaults.details)}
          markEdited={markEdited}
          getError={getError}
        />
      ) : (
        <>
          <Field data-invalid={eventNameError ? 'true' : undefined}>
            <FieldLabel htmlFor="marketingEventName">
              Name or title of event <Required />
            </FieldLabel>
            <Input
              id="marketingEventName"
              name="marketingEventName"
              autoComplete="off"
              defaultValue={state.values?.marketingEventName ?? defaults.eventName}
              onChange={() => markEdited('marketingEventName')}
              aria-invalid={eventNameError ? true : undefined}
              placeholder="If this is not for an event, you may enter NA."
            />
            <FieldError>{eventNameError}</FieldError>
          </Field>

          <Field data-invalid={audienceError ? 'true' : undefined}>
            <FieldLabel>
              Target audience <Required />
            </FieldLabel>
            <FieldDescription>Select all that apply.</FieldDescription>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {MARKETING_TARGET_AUDIENCES.map((a) => (
                <label
                  key={a}
                  className="flex items-center gap-2 text-sm text-foreground"
                >
                  <input
                    type="checkbox"
                    name="marketingTargetAudience"
                    value={a}
                    checked={audience.includes(a)}
                    onChange={(e) => toggleAudience(a, e.target.checked)}
                    className="h-4 w-4 rounded border-input text-primary focus:ring-2 focus:ring-ring"
                  />
                  {MARKETING_TARGET_AUDIENCE_LABELS[a]}
                </label>
              ))}
            </div>
            <FieldError>{audienceError}</FieldError>
          </Field>

          {audience.includes('other') ? (
            <Field data-invalid={audienceOtherError ? 'true' : undefined}>
              <FieldLabel htmlFor="marketingTargetAudienceOther">
                Other audience <Required />
              </FieldLabel>
              <Input
                id="marketingTargetAudienceOther"
                name="marketingTargetAudienceOther"
                autoComplete="off"
                defaultValue={
                  state.values?.marketingTargetAudienceOther ??
                  defaults.targetAudienceOther
                }
                onChange={() => markEdited('marketingTargetAudienceOther')}
                aria-invalid={audienceOtherError ? true : undefined}
                placeholder="Describe the other audience"
              />
              <FieldError>{audienceOtherError}</FieldError>
            </Field>
          ) : null}

          <Field data-invalid={keyMessageError ? 'true' : undefined}>
            <FieldLabel htmlFor="marketingKeyMessage">
              Key message or theme <Required />
            </FieldLabel>
            <Textarea
              id="marketingKeyMessage"
              name="marketingKeyMessage"
              rows={3}
              defaultValue={
                state.values?.marketingKeyMessage ?? defaults.keyMessage
              }
              onChange={() => markEdited('marketingKeyMessage')}
              aria-invalid={keyMessageError ? true : undefined}
              placeholder="What is the main takeaway?"
            />
            <FieldError>{keyMessageError}</FieldError>
          </Field>

          <Field data-invalid={sizeFormatError ? 'true' : undefined}>
            <FieldLabel>
              Size / format needed <Required />
            </FieldLabel>
            <FieldDescription>Select all that apply.</FieldDescription>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {MARKETING_SIZE_FORMATS.map((s) => (
                <label
                  key={s}
                  className="flex items-center gap-2 text-sm text-foreground"
                >
                  <input
                    type="checkbox"
                    name="marketingSizeFormat"
                    value={s}
                    checked={sizeFormats.includes(s)}
                    onChange={(e) => toggleSizeFormat(s, e.target.checked)}
                    className="h-4 w-4 rounded border-input text-primary focus:ring-2 focus:ring-ring"
                  />
                  {MARKETING_SIZE_FORMAT_LABELS[s]}
                </label>
              ))}
            </div>
            <FieldError>{sizeFormatError}</FieldError>
          </Field>

          {sizeFormats.includes('other') ? (
            <Field data-invalid={sizeFormatOtherError ? 'true' : undefined}>
              <FieldLabel htmlFor="marketingSizeFormatOther">
                Other size / format <Required />
              </FieldLabel>
              <Input
                id="marketingSizeFormatOther"
                name="marketingSizeFormatOther"
                autoComplete="off"
                defaultValue={
                  state.values?.marketingSizeFormatOther ??
                  defaults.sizeFormatOther
                }
                onChange={() => markEdited('marketingSizeFormatOther')}
                aria-invalid={sizeFormatOtherError ? true : undefined}
                placeholder="Describe the size or format"
              />
              <FieldError>{sizeFormatOtherError}</FieldError>
            </Field>
          ) : null}
        </>
      )}
    </FieldGroup>
  )
}

// The value a form field starts with: what the user just submitted (or a saved
// draft) wins over what is stored on the work order. Multi-value answers are
// comma-joined in AuthState.values.
function initialAnswer(
  state: AuthState,
  defaults: MarketingAnswers,
  name: string
): string | string[] | undefined {
  return state.values?.[name] ?? defaults[name]
}

function initialChoices(
  set: MarketingQuestionSet,
  state: AuthState,
  defaults: MarketingAnswers
): Record<string, string[]> {
  const choices: Record<string, string[]> = {}
  for (const q of set.questions) {
    if (q.kind !== 'radio' && q.kind !== 'checkbox') continue
    const value = initialAnswer(state, defaults, fieldName(q.key))
    choices[q.key] =
      value === undefined
        ? []
        : (Array.isArray(value) ? value : value.split(',')).filter(
            (v) => v.length > 0
          )
  }
  return choices
}

function QuestionSetFields({
  set,
  state,
  defaults,
  markEdited,
  getError,
}: {
  set: MarketingQuestionSet
  state: AuthState
  defaults: MarketingAnswers
  markEdited: (name: string) => void
  getError: (name: string) => string | undefined
}) {
  // Choice answers are controlled because they show and hide follow-up
  // questions and "other" boxes. Text answers stay uncontrolled.
  const [storedState, setStoredState] = useState(state)
  const [choices, setChoices] = useState(() =>
    initialChoices(set, state, defaults)
  )
  if (storedState !== state) {
    setStoredState(state)
    setChoices(initialChoices(set, state, defaults))
  }

  function pick(q: MarketingQuestion, value: string, checked: boolean) {
    setChoices((prev) => {
      const current = prev[q.key] ?? []
      const next =
        q.kind === 'checkbox'
          ? checked
            ? [...current, value]
            : current.filter((v) => v !== value)
          : [value]
      return { ...prev, [q.key]: next }
    })
    markEdited(fieldName(q.key))
  }

  const textDefault = (name: string) => {
    const value = initialAnswer(state, defaults, name)
    return Array.isArray(value) ? value.join(', ') : (value ?? '')
  }

  return (
    <>
      {set.intro ? (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-900/30 dark:text-amber-300">
          {set.intro}
        </p>
      ) : null}
      {set.questions.map((q) => {
        if (!isQuestionShown(q, choices)) return null
        const name = fieldName(q.key)
        const error = getError(name)

        if (q.kind === 'radio' || q.kind === 'checkbox') {
          const picked = choices[q.key] ?? []
          const otherName = otherFieldName(q.key)
          const otherError = getError(otherName)
          return (
            <div key={q.key} className="flex flex-col gap-5">
              <Field data-invalid={error ? 'true' : undefined}>
                <FieldLabel>
                  {q.label} {q.required ? <Required /> : null}
                </FieldLabel>
                {q.help ? <FieldDescription>{q.help}</FieldDescription> : null}
                <div
                  role={q.kind === 'radio' ? 'radiogroup' : 'group'}
                  aria-label={q.label}
                  className={
                    q.options.length <= 2
                      ? 'flex flex-wrap gap-x-6 gap-y-2'
                      : 'grid grid-cols-1 gap-2 sm:grid-cols-2'
                  }
                >
                  {q.options.map((o) => (
                    <label
                      key={o.value}
                      className="flex items-center gap-2 text-sm text-foreground"
                    >
                      <input
                        type={q.kind}
                        name={name}
                        value={o.value}
                        checked={picked.includes(o.value)}
                        onChange={(e) => pick(q, o.value, e.target.checked)}
                        className={
                          q.kind === 'radio'
                            ? 'h-4 w-4 border-input text-primary focus:ring-2 focus:ring-ring'
                            : 'h-4 w-4 rounded border-input text-primary focus:ring-2 focus:ring-ring'
                        }
                      />
                      {o.label}
                    </label>
                  ))}
                </div>
                <FieldError>{error}</FieldError>
              </Field>
              {picked.includes('other') ? (
                <Field data-invalid={otherError ? 'true' : undefined}>
                  <FieldLabel htmlFor={otherName}>
                    {q.otherLabel ?? 'Other'} <Required />
                  </FieldLabel>
                  <Input
                    id={otherName}
                    name={otherName}
                    autoComplete="off"
                    defaultValue={textDefault(otherName)}
                    onChange={() => markEdited(otherName)}
                    aria-invalid={otherError ? true : undefined}
                  />
                  <FieldError>{otherError}</FieldError>
                </Field>
              ) : null}
            </div>
          )
        }

        return (
          <Field key={q.key} data-invalid={error ? 'true' : undefined}>
            <FieldLabel htmlFor={name}>
              {q.label} {q.required ? <Required /> : null}
            </FieldLabel>
            {q.help ? <FieldDescription>{q.help}</FieldDescription> : null}
            {q.kind === 'textarea' ? (
              <Textarea
                id={name}
                name={name}
                rows={3}
                defaultValue={textDefault(name)}
                onChange={() => markEdited(name)}
                aria-invalid={error ? true : undefined}
              />
            ) : (
              <Input
                id={name}
                name={name}
                type={q.kind}
                autoComplete="off"
                className={
                  q.kind === 'date' || q.kind === 'time'
                    ? 'w-full sm:max-w-xs'
                    : undefined
                }
                defaultValue={textDefault(name)}
                onChange={() => markEdited(name)}
                aria-invalid={error ? true : undefined}
                placeholder={'placeholder' in q ? q.placeholder : undefined}
              />
            )}
            <FieldError>{error}</FieldError>
          </Field>
        )
      })}
    </>
  )
}

function Required() {
  return (
    <span className="text-xs font-normal text-destructive" aria-hidden="true">
      *
    </span>
  )
}
