import { createEmailClient } from '@/lib/email/resend-client'
import { getSiteUrl } from '@/lib/site-url'

// Emails for the maintenance review step: the reviewer is asked to review a
// Completed work order, the technician hears when it is sent back, and each
// reviewer gets a daily summary of what is still waiting. Each returns an
// error string instead of throwing, so a failed send never undoes the status
// change that triggered it.

type ReviewWorkOrder = {
  id: string
  code: string
  title: string
  propertyName?: string | null
  unitNumber?: string | null
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function config(): { apiKey: string; from: string } | { error: string } {
  const apiKey = process.env.RESEND_API_KEY
  const from = process.env.RESEND_FROM_EMAIL
  if (!apiKey) return { error: 'RESEND_API_KEY is not configured.' }
  if (!from) return { error: 'RESEND_FROM_EMAIL is not configured.' }
  return { apiKey, from }
}

function shell(title: string, inner: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#18181b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="padding:40px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#fff;border:1px solid #e4e4e7;border-radius:8px;">
        <tr><td style="padding:32px;">${inner}</td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
}

function button(url: string, label: string): string {
  return `<p style="margin:0;text-align:center;"><a href="${url}" style="display:inline-block;padding:10px 18px;background:#0f766e;color:#fff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:500;">${escapeHtml(label)}</a></p>`
}

function place(wo: ReviewWorkOrder): string {
  return [wo.propertyName, wo.unitNumber].filter(Boolean).join(' · ')
}

function heading(wo: ReviewWorkOrder): string {
  const where = place(wo)
  return `<p style="margin:0 0 2px;font-size:12px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:#0f766e;">${escapeHtml(wo.code)}</p>
<p style="margin:0 0 ${where ? '4' : '16'}px;font-size:18px;font-weight:600;line-height:24px;">${escapeHtml(wo.title)}</p>
${where ? `<p style="margin:0 0 16px;font-size:13px;color:#71717a;">${escapeHtml(where)}</p>` : ''}`
}

function block(label: string, body: string): string {
  return `<p style="margin:0 0 6px;font-size:12px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:#71717a;">${escapeHtml(label)}</p>
<p style="margin:0 0 24px;font-size:14px;line-height:21px;white-space:pre-line;color:#3f3f46;">${escapeHtml(body)}</p>`
}

export async function sendReviewRequestEmail(input: {
  to: string
  reviewerFirstName?: string | null
  completedByName?: string | null
  resolution?: string | null
  workOrder: ReviewWorkOrder
}): Promise<{ error?: string }> {
  const c = config()
  if ('error' in c) return c
  const wo = input.workOrder
  const url = `${getSiteUrl()}/work-orders/${wo.id}`
  const greeting = input.reviewerFirstName ? `Hi ${input.reviewerFirstName},` : 'Hi,'
  const intro = `${input.completedByName ?? 'Maintenance'} marked this work order Completed. Please review the work and state compliance, then close it or send it back.`

  const html = shell(
    'Review needed',
    `<p style="margin:0 0 12px;font-size:15px;line-height:22px;">${escapeHtml(greeting)}</p>
<p style="margin:0 0 20px;font-size:15px;line-height:22px;">${escapeHtml(intro)}</p>
${heading(wo)}
${input.resolution ? block('Resolution', input.resolution) : ''}
${button(url, 'Review work order')}`
  )
  const text = [
    greeting,
    '',
    intro,
    '',
    `${wo.code}: ${wo.title}`,
    place(wo),
    '',
    input.resolution ? `Resolution:\n${input.resolution}\n` : '',
    `Review work order: ${url}`,
  ].join('\n')

  const { error } = await createEmailClient(c.apiKey).emails.send({
    from: c.from,
    to: input.to,
    subject: `Review needed: ${wo.code} - ${wo.title}`,
    html,
    text,
  })
  return error ? { error: error.message } : {}
}

export async function sendSentBackEmail(input: {
  to: string
  technicianFirstName?: string | null
  reviewerName?: string | null
  reason: string
  workOrder: ReviewWorkOrder
}): Promise<{ error?: string }> {
  const c = config()
  if ('error' in c) return c
  const wo = input.workOrder
  const url = `${getSiteUrl()}/work-orders/${wo.id}`
  const greeting = input.technicianFirstName ? `Hi ${input.technicianFirstName},` : 'Hi,'
  const intro = `${input.reviewerName ?? 'The Executive Director'} sent this work order back to In Progress. Please take a look, then mark it Completed again.`

  const html = shell(
    'Work order sent back',
    `<p style="margin:0 0 12px;font-size:15px;line-height:22px;">${escapeHtml(greeting)}</p>
<p style="margin:0 0 20px;font-size:15px;line-height:22px;">${escapeHtml(intro)}</p>
${heading(wo)}
${block('Reason', input.reason)}
${button(url, 'View work order')}`
  )
  const text = [greeting, '', intro, '', `${wo.code}: ${wo.title}`, '', 'Reason:', input.reason, '', `View work order: ${url}`].join('\n')

  const { error } = await createEmailClient(c.apiKey).emails.send({
    from: c.from,
    to: input.to,
    subject: `Sent back: ${wo.code} - ${wo.title}`,
    html,
    text,
  })
  return error ? { error: error.message } : {}
}

export type DigestItem = ReviewWorkOrder & {
  isRecurring: boolean
  waitingDays: number
}

export async function sendReviewDigestEmail(input: {
  to: string
  firstName?: string | null
  asBackup: boolean
  items: DigestItem[]
}): Promise<{ error?: string }> {
  const c = config()
  if ('error' in c) return c
  const site = getSiteUrl()
  const greeting = input.firstName ? `Hi ${input.firstName},` : 'Hi,'
  const n = input.items.length
  const intro = input.asBackup
    ? `As backup reviewer: ${n} maintenance work order${n === 1 ? ' has' : 's have'} been waiting for review for more than two days.`
    : `${n} maintenance work order${n === 1 ? ' is' : 's are'} waiting for your review.`
  const waited = (d: number) => (d <= 0 ? 'today' : d === 1 ? '1 day' : `${d} days`)

  const rows = input.items
    .map(
      (i) => `<tr>
  <td style="padding:8px 0;border-bottom:1px solid #f0f0f2;font-size:14px;line-height:20px;"><a href="${site}/work-orders/${i.id}" style="color:#18181b;text-decoration:none;"><span style="color:#0f766e;font-weight:600;">${escapeHtml(i.code)}</span> ${escapeHtml(i.title)}</a><br /><span style="font-size:12px;color:#71717a;">${escapeHtml([place(i), i.isRecurring ? 'Recurring' : ''].filter(Boolean).join(' · '))}</span></td>
  <td style="padding:8px 0 8px 12px;border-bottom:1px solid #f0f0f2;font-size:12px;color:${i.waitingDays >= 3 ? '#be123c' : '#71717a'};white-space:nowrap;text-align:right;vertical-align:top;">${waited(i.waitingDays)}</td>
</tr>`
    )
    .join('')

  const html = shell(
    'Waiting for your review',
    `<p style="margin:0 0 12px;font-size:15px;line-height:22px;">${escapeHtml(greeting)}</p>
<p style="margin:0 0 16px;font-size:15px;line-height:22px;">${escapeHtml(intro)}</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px;">${rows}</table>
${button(`${site}/work-orders/review`, 'Open my review list')}`
  )
  const text = [
    greeting,
    '',
    intro,
    '',
    ...input.items.map((i) => `${i.code} ${i.title} (${waited(i.waitingDays)})`),
    '',
    `Open my review list: ${site}/work-orders/review`,
  ].join('\n')

  const { error } = await createEmailClient(c.apiKey).emails.send({
    from: c.from,
    to: input.to,
    subject: input.asBackup
      ? `Overdue maintenance reviews (${n})`
      : `Waiting for your review (${n})`,
    html,
    text,
  })
  return error ? { error: error.message } : {}
}
