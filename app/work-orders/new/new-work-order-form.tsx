'use client'

import { RiCheckLine } from '@remixicon/react'
import {
  useActionState,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react'

import { FormSection } from '@/components/forms/form-section'
import { FormError } from '@/components/auth/form-error'
import { SubmitButton } from '@/components/auth/submit-button'
import { Button } from '@/components/ui/button'
import { DateTimePicker } from '@/components/ui/date-time-picker'
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { PhoneInput } from '@/components/ui/phone-input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { AttachmentUploader } from '@/components/work-orders/attachment-uploader'
import { type AttachmentMetadata } from '@/lib/schemas/attachment'
import { useServerErrors } from '@/lib/hooks/use-server-errors'
import {
  CATEGORY_LABELS,
  FREQUENCY_LABELS,
  IT_REQUEST_TYPES,
  IT_REQUEST_TYPE_LABELS,
  MARKETING_BRIEF_EXEMPT_REQUEST_TYPES,
  descriptiveTitleError,
  unitRequiredError,
  MARKETING_DESCRIPTION_PLACEHOLDER,
  PRIORITY_LABELS,
  RECURRENCE_FREQUENCIES,
  RECURRING_CATEGORIES,
  WORK_ORDER_CATEGORIES_BY_LABEL,
  WORK_ORDER_PRIORITIES,
  type MarketingRequestType,
  type WorkOrderCategory,
} from '@/lib/schemas/work-order'
import { cn } from '@/lib/utils'
import {
  selectableProperties,
  toPropertyLabels,
  type PropertyOption,
} from '@/lib/work-orders/properties'

import {
  formatAssigneeLabel,
  type AssignableUser,
} from '@/lib/work-orders/assignable-users'
import {
  clearDraft,
  readFormDraft,
  readStoredDraft,
  saveDraft,
  type WorkOrderDraft,
} from '@/lib/work-orders/draft'
import {
  marketingQuestionSet,
  readMarketingAnswers,
  validateMarketingAnswers,
} from '@/lib/work-orders/marketing-questions'

import { initialAuthState, type AuthState } from '../../(auth)/auth-state'
import { createWorkOrderAction } from '../actions'
import { MarketingFields, emptyMarketingDefaults } from '../marketing-fields'
import { NotifyRecipientsField } from '../notify-recipients-field'
import { RecurrenceReminders } from './recurrence-reminders'

const DESCRIPTION_PLACEHOLDER =
  'What needs to be done? Include anything a technician should know.'

// Each step lists the field names it owns, so a server-side validation error can
// send the user back to the step that contains the offending field.
const STEPS = [
  { title: 'Basics', fields: ['title', 'category', 'priority'] },
  {
    title: 'Details',
    fields: [
      'description',
      'dueAt',
      'assignedTo',
      'itRequestType',
      'frequency',
      'reminderLeadDays',
      'provider',
      'marketingRequestType',
      'marketingRequestTypeOther',
      'marketingEventName',
      'marketingTargetAudience',
      'marketingTargetAudienceOther',
      'marketingKeyMessage',
      'marketingSizeFormat',
      'marketingSizeFormatOther',
    ],
  },
  // Attachments has no fields that the server validates, so an empty list keeps
  // it out of the error-jump logic while still rendering as its own step.
  { title: 'Attachments', fields: [] },
  { title: 'Location', fields: ['property', 'unitNumber'] },
  {
    title: 'Reporter',
    fields: ['reportedByName', 'reportedByEmail', 'reportedByPhone'],
  },
] as const

const LAST_STEP = STEPS.length - 1
const DETAILS_STEP = STEPS.findIndex((s) => s.title === 'Details')

type ReporterDefaults = {
  name?: string
  email?: string
  phone?: string
}

type NewWorkOrderFormProps = {
  // The organization's properties. Only active ones are offered.
  properties: PropertyOption[]
  reporterDefaults?: ReporterDefaults
  assignableUsers: AssignableUser[]
  // Requester submissions get their assignee at approval time, so only roles
  // that file approved work orders directly (administrators) see the field.
  canAssign: boolean
}

// Draft restore reads sessionStorage, which does not exist during SSR. Render
// the form fresh first so the server and first client render match, then, once
// mounted, remount it (via the key) seeded from any saved draft so React re-runs
// the state initializers with the restored values.
export function NewWorkOrderForm(props: NewWorkOrderFormProps): ReactElement {
  const [initialDraft, setInitialDraft] = useState<WorkOrderDraft | null>(null)

  useEffect(() => {
    const stored = readStoredDraft()
    // Deferred to after mount so the server render (no sessionStorage) matches
    // the first client render; the resulting state change remounts the form
    // seeded from the draft.
    /* eslint-disable-next-line react-hooks/set-state-in-effect */
    if (stored) setInitialDraft(stored)
  }, [])

  return (
    <NewWorkOrderFormInner
      key={initialDraft ? 'restored' : 'fresh'}
      initialDraft={initialDraft}
      {...props}
    />
  )
}

function NewWorkOrderFormInner({
  properties,
  reporterDefaults,
  assignableUsers,
  canAssign,
  initialDraft,
}: NewWorkOrderFormProps & { initialDraft: WorkOrderDraft | null }) {
  const propertyChoices = selectableProperties(properties)
  const propertyItems = toPropertyLabels(properties)
  // Value -> label maps let the Select render the chosen option's label (not the
  // raw stored value) without the dropdown items being mounted, and still show
  // the placeholder when nothing is selected.
  const assigneeItems = Object.fromEntries(
    assignableUsers.map((u) => [u.user_id, formatAssigneeLabel(u)])
  )
  // Seed from a restored draft when present, so every field wired to
  // state.values rehydrates through the same path used for failed submissions.
  const seededState: AuthState = initialDraft
    ? { status: 'idle', values: initialDraft.values }
    : initialAuthState
  const [state, action] = useActionState(createWorkOrderAction, seededState)
  const { markEdited, getError } = useServerErrors(state, state.fieldErrors)

  // Notes are kept in local state so they survive failed form submissions, and
  // are seeded from a restored draft.
  const [notes, setNotes] = useState<string[]>(initialDraft?.notes ?? [])

  // Attachments restored from a draft: parse the stored metadata (bytes remain
  // in the bucket) and drop any entry that no longer deserializes cleanly.
  const restoredAttachments: AttachmentMetadata[] = (
    initialDraft?.attachments ?? []
  )
    .map((raw) => {
      try {
        return JSON.parse(raw) as AttachmentMetadata
      } catch {
        return null
      }
    })
    .filter(
      (meta): meta is AttachmentMetadata =>
        meta !== null && typeof meta.key === 'string'
    )

  // Seed recurrence reminder defaults: a single 2-week alert on a fresh form, or
  // the echoed values after a failed submit so selections survive validation.
  const reminderLeadDefaults =
    state.values?.reminderLeadDays === undefined
      ? [14]
      : state.values.reminderLeadDays
          .split(',')
          .filter(Boolean)
          .map(Number)
  const notifyRecipientDefaults = (state.values?.notifyRecipients ?? '')
    .split(',')
    .filter(Boolean)
  const [step, setStep] = useState(0)
  // True while an attachment is still uploading, so the wizard can block
  // advancing off the Attachments step until the upload finishes.
  const [attachmentsUploading, setAttachmentsUploading] = useState(false)
  // Client-side validation errors for the current step. Merged with server
  // errors for display, and cleared as the user edits each field.
  const [stepErrors, setStepErrors] = useState<Record<string, string>>({})
  const formRef = useRef<HTMLFormElement>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Once the form is submitted the draft is cleared, so stop saving until the
  // user edits again (which re-enables it after a validation error).
  const submittedRef = useRef(false)

  // Debounced snapshot of the whole form into sessionStorage.
  function scheduleSave() {
    if (submittedRef.current) return
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      const form = formRef.current
      if (form) saveDraft(readFormDraft(form))
    }, 400)
  }

  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current)
    }
  }, [])

  // A returned action state means the submit did not redirect (validation
  // failed), so re-enable draft saving as the user fixes the flagged fields.
  useEffect(() => {
    if (state.status === 'error') submittedRef.current = false
  }, [state])

  // Selects must be controlled so Base UI doesn't warn when state.values flips
  // from undefined (first render) to a string (after a failed submission).
  // Reset to the latest server values whenever a new action state arrives.
  const [storedState, setStoredState] = useState(state)
  const [categoryValue, setCategoryValue] = useState<string>(
    state.values?.category ?? ''
  )
  const [priorityValue, setPriorityValue] = useState<string>(
    state.values?.priority ?? ''
  )
  const [propertyValue, setPropertyValue] = useState<string>(
    state.values?.property ?? ''
  )
  const [assignedToValue, setAssignedToValue] = useState<string>(
    state.values?.assignedTo ?? ''
  )
  const [frequencyValue, setFrequencyValue] = useState<string>(
    state.values?.frequency ?? ''
  )
  const [itRequestTypeValue, setItRequestTypeValue] = useState<string>(
    state.values?.itRequestType ?? ''
  )
  if (storedState !== state) {
    setStoredState(state)
    setStepErrors({})
    setCategoryValue(state.values?.category ?? '')
    setPriorityValue(state.values?.priority ?? '')
    setPropertyValue(state.values?.property ?? '')
    setAssignedToValue(state.values?.assignedTo ?? '')
    setFrequencyValue(state.values?.frequency ?? '')
    setItRequestTypeValue(state.values?.itRequestType ?? '')
    // After a failed submit, jump to the first step that has an error so the
    // user sees what needs fixing.
    if (state.status === 'error' && state.fieldErrors) {
      const fieldErrors = state.fieldErrors
      // Marketing question-set answers (md_*) live on the Details step.
      const errorStep = STEPS.findIndex(
        (s, i) =>
          s.fields.some((f) => fieldErrors[f]) ||
          (i === DETAILS_STEP &&
            Object.keys(fieldErrors).some((f) => f.startsWith('md_')))
      )
      if (errorStep >= 0) setStep(errorStep)
    }
  }

  // Required-field checks for one step. Returns a map of field -> message. The
  // server still re-validates everything on submit; this just gates navigation.
  function validateStep(index: number, fd: FormData): Record<string, string> {
    const errors: Record<string, string> = {}
    const val = (name: string) => String(fd.get(name) ?? '').trim()

    if (index === 0) {
      if (!val('title')) errors.title = 'Title is required'
      else {
        const titleError = descriptiveTitleError(val('title'), val('category'))
        if (titleError) errors.title = titleError
      }
      if (!val('category')) errors.category = 'Select a category'
      if (!val('priority')) errors.priority = 'Select a priority'
    } else if (index === 1) {
      if (!val('description')) errors.description = 'Description is required'
      if (
        RECURRING_CATEGORIES.has(categoryValue as WorkOrderCategory) &&
        val('frequency') &&
        !val('dueAt')
      ) {
        errors.dueAt = 'A first due date is required for recurring work orders'
      }
      if (categoryValue === 'marketing') {
        const requestType = val('marketingRequestType')
        if (!requestType) {
          errors.marketingRequestType = 'Select a type of request'
        } else if (requestType === 'other' && !val('marketingRequestTypeOther')) {
          errors.marketingRequestTypeOther = 'Describe the type of request'
        }
        // Types with their own question set answer it instead of the brief.
        const questionSet = marketingQuestionSet(requestType)
        if (questionSet) {
          Object.assign(
            errors,
            validateMarketingAnswers(questionSet, readMarketingAnswers(fd))
              .errors
          )
        }
        const needsBrief =
          !!requestType &&
          !MARKETING_BRIEF_EXEMPT_REQUEST_TYPES.has(
            requestType as MarketingRequestType
          )
        if (needsBrief) {
          if (!val('marketingEventName')) {
            errors.marketingEventName = 'Enter a name or title (or NA)'
          }
          const audience = fd.getAll('marketingTargetAudience').map(String)
          if (audience.length === 0) {
            errors.marketingTargetAudience = 'Select at least one audience'
          } else if (
            audience.includes('other') &&
            !val('marketingTargetAudienceOther')
          ) {
            errors.marketingTargetAudienceOther = 'Describe the other audience'
          }
          if (!val('marketingKeyMessage')) {
            errors.marketingKeyMessage = 'Enter the key message or theme'
          }
          const sizeFormat = fd.getAll('marketingSizeFormat').map(String)
          if (sizeFormat.length === 0) {
            errors.marketingSizeFormat = 'Select a size or format'
          } else if (
            sizeFormat.includes('other') &&
            !val('marketingSizeFormatOther')
          ) {
            errors.marketingSizeFormatOther = 'Describe the size or format'
          }
        }
      }
    } else if (index === 3) {
      if (categoryValue !== 'it' && !val('property')) {
        errors.property = 'Select a facility'
      }
      const unitError = unitRequiredError(val('unitNumber'), categoryValue)
      if (unitError) errors.unitNumber = unitError
    }

    return errors
  }

  function goToStep(target: number) {
    // Going back (or to the current step) is always allowed.
    if (target <= step) {
      setStepErrors({})
      setStep(target)
      return
    }
    // Never advance while an attachment is still uploading.
    if (attachmentsUploading) return
    // Going forward requires the current step to be valid.
    const form = formRef.current
    if (!form) return
    const errors = validateStep(step, new FormData(form))
    if (Object.keys(errors).length > 0) {
      setStepErrors(errors)
      return
    }
    setStepErrors({})
    setStep(Math.min(step + 1, LAST_STEP))
  }

  // Merge client step errors with server errors for display.
  function fieldError(name: string): string | undefined {
    return stepErrors[name] ?? getError(name)
  }

  // Clear a field's client error as soon as it's edited, and defer server-error
  // hiding to the existing hook.
  function editField(name: string) {
    markEdited(name)
    scheduleSave()
    setStepErrors((prev) => {
      if (!(name in prev)) return prev
      const next = { ...prev }
      delete next[name]
      return next
    })
  }

  const titleError = fieldError('title')
  const categoryError = fieldError('category')
  const priorityError = fieldError('priority')
  const propertyError = fieldError('property')
  const assignedToError = fieldError('assignedTo')
  const unitNumberError = fieldError('unitNumber')
  const dueAtError = fieldError('dueAt')
  const descriptionError = fieldError('description')
  const itRequestTypeError = fieldError('itRequestType')
  const nameError = fieldError('reportedByName')
  const emailError = fieldError('reportedByEmail')
  const phoneError = fieldError('reportedByPhone')

  // Steps are kept mounted (hidden, not unmounted) so every field is still
  // submitted in the single Server Action call. Enter on a non-final step would
  // otherwise submit early, so suppress it outside of textareas / the last step.
  function handleKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (
      event.key === 'Enter' &&
      step < LAST_STEP &&
      (event.target as HTMLElement).tagName !== 'TEXTAREA'
    ) {
      event.preventDefault()
    }
  }

  // The action redirects on success (so the client never sees a success state)
  // and returns a state on validation failure. Clearing on submit is safe: a
  // failure re-seeds the form from state.values, and editing re-enables saving.
  function handleSubmit() {
    submittedRef.current = true
    if (saveTimer.current) clearTimeout(saveTimer.current)
    clearDraft()
  }

  return (
    <form
      ref={formRef}
      action={action}
      noValidate
      onKeyDown={handleKeyDown}
      onInput={scheduleSave}
      onSubmit={handleSubmit}
      className="flex flex-col gap-6"
    >
      <StepIndicator current={step} onSelect={goToStep} />

      <FormError state={state} />

      {/* Step 1 — Basics */}
      <StepPanel active={step === 0}>
        <FormSection
          id="basics"
          title="Basics"
          description="Name the request, and tell us its type and urgency."
        >
          <FieldGroup className="flex flex-col gap-5">
            <Field data-invalid={titleError ? 'true' : undefined}>
              <FieldLabel htmlFor="title">
                Title <Required />
              </FieldLabel>
              <Input
                id="title"
                name="title"
                autoComplete="off"
                defaultValue={state.values?.title}
                onChange={() => editField('title')}
                aria-invalid={titleError ? true : undefined}
                placeholder={
                  categoryValue === 'maintenance'
                    ? "What's wrong? e.g. Ceiling leak above bed"
                    : 'A short, descriptive name for this work order'
                }
                maxLength={120}
                required
              />
              {/* Maintenance titles kept arriving as an apartment number
                  ("101") or a single word ("Door"), so Maintenance asks for
                  the problem; the apartment goes in the Location step. */}
              {categoryValue === 'maintenance' && !titleError ? (
                <FieldDescription>
                  Describe the problem, not the location: &ldquo;PTAC not
                  cooling&rdquo;, &ldquo;Door won&rsquo;t latch&rdquo;. Add the
                  apartment number in the Location step.
                </FieldDescription>
              ) : null}
              <FieldError>{titleError}</FieldError>
            </Field>

            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <Field data-invalid={categoryError ? 'true' : undefined}>
                <FieldLabel htmlFor="category">
                  Category <Required />
                </FieldLabel>
                <Select
                  name="category"
                  items={CATEGORY_LABELS}
                  value={categoryValue}
                  onValueChange={(v) => {
                    setCategoryValue(typeof v === 'string' ? v : '')
                    editField('category')
                  }}
                >
                  <SelectTrigger
                    id="category"
                    className="w-full"
                    aria-invalid={categoryError ? true : undefined}
                  >
                    <SelectValue placeholder="Select a category" />
                  </SelectTrigger>
                  <SelectContent>
                    {WORK_ORDER_CATEGORIES_BY_LABEL.map((c) => (
                      <SelectItem key={c} value={c}>
                        {CATEGORY_LABELS[c]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError>{categoryError}</FieldError>
              </Field>

              <Field data-invalid={priorityError ? 'true' : undefined}>
                <FieldLabel htmlFor="priority">
                  Priority <Required />
                </FieldLabel>
                <Select
                  name="priority"
                  items={PRIORITY_LABELS}
                  value={priorityValue}
                  onValueChange={(v) => {
                    setPriorityValue(typeof v === 'string' ? v : '')
                    editField('priority')
                  }}
                >
                  <SelectTrigger
                    id="priority"
                    className="w-full"
                    aria-invalid={priorityError ? true : undefined}
                  >
                    <SelectValue placeholder="Select a priority" />
                  </SelectTrigger>
                  <SelectContent>
                    {WORK_ORDER_PRIORITIES.map((p) => (
                      <SelectItem key={p} value={p}>
                        {PRIORITY_LABELS[p]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError>{priorityError}</FieldError>
              </Field>
            </div>
          </FieldGroup>
        </FormSection>
      </StepPanel>

      {/* Step 2 — Details */}
      <StepPanel active={step === 1}>
        <FormSection
          id="details"
          title="Details"
          description="What needs to happen, who owns it, and by when."
        >
          <FieldGroup className="flex flex-col gap-5">
            {categoryValue === 'it' ? (
              <Field data-invalid={itRequestTypeError ? 'true' : undefined}>
                <FieldLabel htmlFor="itRequestType">
                  Type of request <Optional />
                </FieldLabel>
                <Select
                  name="itRequestType"
                  items={IT_REQUEST_TYPE_LABELS}
                  value={itRequestTypeValue}
                  onValueChange={(v) => {
                    setItRequestTypeValue(typeof v === 'string' ? v : '')
                    editField('itRequestType')
                  }}
                >
                  <SelectTrigger
                    id="itRequestType"
                    className="w-full sm:max-w-sm"
                    aria-invalid={itRequestTypeError ? true : undefined}
                  >
                    <SelectValue placeholder="Not specified" />
                  </SelectTrigger>
                  <SelectContent>
                    {IT_REQUEST_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {IT_REQUEST_TYPE_LABELS[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError>{itRequestTypeError}</FieldError>
              </Field>
            ) : null}

            <Field data-invalid={descriptionError ? 'true' : undefined}>
              <FieldLabel htmlFor="description">
                Description <Required />
              </FieldLabel>
              <Textarea
                id="description"
                name="description"
                rows={5}
                defaultValue={state.values?.description}
                onChange={() => editField('description')}
                aria-invalid={descriptionError ? true : undefined}
                placeholder={
                  categoryValue === 'marketing'
                    ? MARKETING_DESCRIPTION_PLACEHOLDER
                    : DESCRIPTION_PLACEHOLDER
                }
                required
              />
              <FieldError>{descriptionError}</FieldError>
            </Field>

            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              {canAssign ? (
                <Field data-invalid={assignedToError ? 'true' : undefined}>
                  <FieldLabel htmlFor="assignedTo">
                    Assignee <Optional />
                  </FieldLabel>
                  <Select
                    name="assignedTo"
                    items={assigneeItems}
                    value={assignedToValue}
                    onValueChange={(v) => {
                      setAssignedToValue(typeof v === 'string' ? v : '')
                      editField('assignedTo')
                    }}
                  >
                    <SelectTrigger
                      id="assignedTo"
                      className="w-full"
                      aria-invalid={assignedToError ? true : undefined}
                    >
                      <SelectValue placeholder="Unassigned" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={null}>Unassigned</SelectItem>
                      {assignableUsers.map((u) => (
                        <SelectItem key={u.user_id} value={u.user_id}>
                          {formatAssigneeLabel(u)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldError>{assignedToError}</FieldError>
                </Field>
              ) : null}

              <Field data-invalid={dueAtError ? 'true' : undefined}>
                <FieldLabel htmlFor="dueAt">
                  Due date and time <Optional />
                </FieldLabel>
                <DateTimePicker
                  id="dueAt"
                  name="dueAt"
                  value={state.values?.dueAt}
                  ariaInvalid={dueAtError ? true : undefined}
                  onChange={() => editField('dueAt')}
                  className="w-full"
                  disablePast
                />
                <FieldError>{dueAtError}</FieldError>
              </Field>
            </div>
          </FieldGroup>
        </FormSection>

        <FormSection
          id="recipients"
          title="Notifications"
          description="Recipients get notified of every update to this work order, just like the assignee."
        >
          <div className="flex flex-col gap-5">
            <NotifyRecipientsField
              users={assignableUsers}
              defaultValue={notifyRecipientDefaults}
            />
            {RECURRING_CATEGORIES.has(categoryValue as WorkOrderCategory) ? (
              <RecurrenceReminders defaultLeadDays={reminderLeadDefaults} />
            ) : null}
          </div>
        </FormSection>

        {RECURRING_CATEGORIES.has(categoryValue as WorkOrderCategory) ? (
          <FormSection
            id="recurrence"
            title="Repeat"
            description="Make this a recurring inspection or license. The due date above is the first occurrence; later ones are filed automatically."
          >
            <FieldGroup className="flex flex-col gap-5">
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="frequency">
                    Frequency <Optional />
                  </FieldLabel>
                  <Select
                    name="frequency"
                    items={FREQUENCY_LABELS}
                    value={frequencyValue}
                    onValueChange={(v) => {
                      setFrequencyValue(typeof v === 'string' ? v : '')
                      editField('frequency')
                      // Selecting a cadence makes the due date required, so clear
                      // any stale due-date error as the requirement changes.
                      editField('dueAt')
                    }}
                  >
                    <SelectTrigger id="frequency" className="w-full">
                      <SelectValue placeholder="Does not repeat" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={null}>Does not repeat</SelectItem>
                      {RECURRENCE_FREQUENCIES.map((f) => (
                        <SelectItem key={f} value={f}>
                          {FREQUENCY_LABELS[f]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                <Field>
                  <FieldLabel htmlFor="provider">
                    Provider <Optional />
                  </FieldLabel>
                  <Input
                    id="provider"
                    name="provider"
                    autoComplete="off"
                    placeholder="e.g. Cartersville Sprinkler"
                    defaultValue={state.values?.provider}
                    onChange={() => editField('provider')}
                  />
                </Field>
              </div>
            </FieldGroup>
          </FormSection>
        ) : null}

        {categoryValue === 'marketing' ? (
          <FormSection
            id="marketing"
            title="Marketing brief"
            description="Details the design team needs for this marketing request."
          >
            <MarketingFields
              state={state}
              defaults={emptyMarketingDefaults}
              markEdited={editField}
              getError={fieldError}
            />
          </FormSection>
        ) : null}
      </StepPanel>

      {/* Step 3 — Attachments */}
      <StepPanel active={step === 2}>
        <FormSection
          id="attachments"
          title="Attachments"
          description="Optional. Attach a photo or document so reviewers can see the problem."
        >
          <AttachmentUploader
            compressImages={categoryValue !== 'marketing'}
            category={categoryValue}
            initialAttachments={restoredAttachments}
            onChange={scheduleSave}
            onUploadingChange={setAttachmentsUploading}
          />
        </FormSection>
      </StepPanel>

      {/* Step 4 — Location */}
      <StepPanel active={step === 3}>
        <FormSection
          id="location"
          title="Location"
          description="Where is the work needed?"
        >
          <FieldGroup className="flex flex-col gap-5">
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <Field data-invalid={propertyError ? 'true' : undefined}>
                <FieldLabel htmlFor="property">
                  Facility {categoryValue === 'it' ? <Optional /> : <Required />}
                </FieldLabel>
                <Select
                  name="property"
                  items={propertyItems}
                  value={propertyValue}
                  onValueChange={(v) => {
                    setPropertyValue(typeof v === 'string' ? v : '')
                    editField('property')
                  }}
                >
                  <SelectTrigger
                    id="property"
                    className="w-full"
                    aria-invalid={propertyError ? true : undefined}
                  >
                    <SelectValue placeholder="Select a facility" />
                  </SelectTrigger>
                  <SelectContent>
                    {propertyChoices.map((p) => (
                      <SelectItem key={p.key} value={p.key}>
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError>{propertyError}</FieldError>
              </Field>

              <Field data-invalid={unitNumberError ? 'true' : undefined}>
                <FieldLabel htmlFor="unitNumber">
                  Apartment Number/Area{' '}
                  {categoryValue === 'maintenance' ? <Required /> : <Optional />}
                </FieldLabel>
                <Input
                  id="unitNumber"
                  name="unitNumber"
                  autoComplete="off"
                  defaultValue={state.values?.unitNumber}
                  onChange={() => editField('unitNumber')}
                  aria-invalid={unitNumberError ? true : undefined}
                  placeholder={
                    categoryValue === 'maintenance' ? 'e.g. B30 or Kitchen' : 'e.g. 2A'
                  }
                />
                <FieldError>{unitNumberError}</FieldError>
              </Field>
            </div>
          </FieldGroup>
        </FormSection>
      </StepPanel>

      {/* Step 5 — Reporter & notes */}
      <StepPanel active={step === 4}>
        <FormSection
          id="reporter"
          title="Reporter"
          description="Pre-filled with your details. Update them if you're filing this on behalf of someone else."
        >
          <FieldGroup className="grid grid-cols-1 gap-5 sm:grid-cols-3">
            <Field data-invalid={nameError ? 'true' : undefined}>
              <FieldLabel htmlFor="reportedByName">
                Name <Optional />
              </FieldLabel>
              <Input
                id="reportedByName"
                name="reportedByName"
                autoComplete="name"
                placeholder="e.g. Alex Doe"
                defaultValue={
                  state.values?.reportedByName ?? reporterDefaults?.name
                }
                onChange={() => editField('reportedByName')}
                aria-invalid={nameError ? true : undefined}
              />
              <FieldError>{nameError}</FieldError>
            </Field>

            <Field data-invalid={emailError ? 'true' : undefined}>
              <FieldLabel htmlFor="reportedByEmail">
                Email <Optional />
              </FieldLabel>
              <Input
                id="reportedByEmail"
                name="reportedByEmail"
                type="email"
                autoComplete="email"
                placeholder="name@example.com"
                defaultValue={
                  state.values?.reportedByEmail ?? reporterDefaults?.email
                }
                onChange={() => editField('reportedByEmail')}
                aria-invalid={emailError ? true : undefined}
              />
              <FieldError>{emailError}</FieldError>
            </Field>

            <Field data-invalid={phoneError ? 'true' : undefined}>
              <FieldLabel htmlFor="reportedByPhone">
                Phone <Optional />
              </FieldLabel>
              <PhoneInput
                id="reportedByPhone"
                name="reportedByPhone"
                autoComplete="tel"
                placeholder="(555) 123-4567"
                defaultValue={
                  state.values?.reportedByPhone ?? reporterDefaults?.phone
                }
                onValueChange={() => editField('reportedByPhone')}
                aria-invalid={phoneError ? true : undefined}
              />
              <FieldError>{phoneError}</FieldError>
            </Field>
          </FieldGroup>
        </FormSection>

        <FormSection
          id="notes"
          title="Notes"
          description="Optional notes for the team. Add context or instructions that should appear with the work order."
        >
          <div className="flex flex-col gap-3">
            {notes.length > 0 ? (
              <ul className="flex flex-col gap-3">
                {notes.map((body, index) => (
                  <li key={index} className="flex items-start gap-2">
                    <Textarea
                      name="note"
                      rows={3}
                      value={body}
                      onChange={(e) => {
                        const next = [...notes]
                        next[index] = e.target.value
                        setNotes(next)
                      }}
                      placeholder="Write a note visible to everyone on this work order…"
                      className="flex-1"
                    />
                    <button
                      type="button"
                      aria-label="Remove note"
                      onClick={() => {
                        setNotes(notes.filter((_, i) => i !== index))
                        scheduleSave()
                      }}
                      className="mt-1.5 rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <span aria-hidden="true" className="text-lg leading-none">
                        &times;
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <button
              type="button"
              onClick={() => setNotes([...notes, ''])}
              className="self-start text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              + Add a note
            </button>
          </div>
        </FormSection>
      </StepPanel>

      {/* Navigation. On the first step there is no Back button; an empty
          spacer keeps Continue right-aligned, and rendering nothing (rather than
          an invisible button) avoids it flashing in during the draft-restore
          remount. */}
      <div className="flex items-center justify-between gap-3 pt-2">
        {step > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={() => goToStep(step - 1)}
          >
            Back
          </Button>
        ) : (
          <span />
        )}
        {step < LAST_STEP ? (
          <Button
            type="button"
            size="lg"
            onClick={() => goToStep(step + 1)}
            disabled={attachmentsUploading}
          >
            {attachmentsUploading ? 'Uploading…' : 'Continue'}
          </Button>
        ) : (
          <SubmitButton label="Create work order" pendingLabel="Creating..." />
        )}
      </div>
    </form>
  )
}

function StepIndicator({
  current,
  onSelect,
}: {
  current: number
  onSelect: (step: number) => void
}) {
  return (
    <nav
      aria-label="Progress"
      className="flex flex-wrap items-center gap-x-2 gap-y-2"
    >
      {STEPS.map((s, i) => {
        const isCurrent = i === current
        const isComplete = i < current
        // Forward steps are locked until the current step passes validation.
        const isLocked = i > current
        return (
          <button
            key={s.title}
            type="button"
            onClick={() => onSelect(i)}
            disabled={isLocked}
            aria-current={isCurrent ? 'step' : undefined}
            className={cn(
              'flex items-center gap-2 rounded-full py-1.5 pr-3.5 pl-1.5 text-sm transition-colors',
              isCurrent
                ? 'bg-primary/10 text-foreground'
                : isLocked
                  ? 'text-muted-foreground/50'
                  : 'text-muted-foreground hover:bg-muted'
            )}
          >
            <span
              className={cn(
                'flex size-6 items-center justify-center rounded-full text-xs font-semibold',
                isCurrent
                  ? 'bg-primary text-primary-foreground'
                  : isComplete
                    ? 'bg-primary/20 text-primary'
                    : 'bg-muted text-muted-foreground'
              )}
            >
              {isComplete ? (
                <RiCheckLine className="size-3.5" aria-hidden="true" />
              ) : (
                i + 1
              )}
            </span>
            <span className="font-medium">{s.title}</span>
          </button>
        )
      })}
    </nav>
  )
}

function StepPanel({
  active,
  children,
}: {
  active: boolean
  children: ReactNode
}) {
  // Hidden (not unmounted) so all fields stay in the form and submit together.
  return <div className={active ? 'flex flex-col gap-6' : 'hidden'}>{children}</div>
}

function Required() {
  return (
    <span className="text-xs font-normal text-destructive" aria-hidden="true">
      *
    </span>
  )
}

function Optional() {
  return (
    <span
      className="text-xs font-normal text-muted-foreground"
      aria-hidden="true"
    >
      (optional)
    </span>
  )
}
