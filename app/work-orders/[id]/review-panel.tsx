'use client'

import { RiShieldCheckLine } from '@remixicon/react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { announceReviewCountChanged } from '@/lib/work-orders/review-events'

import {
  approveMaintenanceReviewAction,
  sendBackMaintenanceReviewAction,
} from '../actions'

// Shown on a Completed maintenance work order. Everyone sees who it is waiting
// on; the community's reviewer (or backup) also gets the two decisions: close
// it after checking the fix and state compliance, or send it back with a reason.
export function ReviewPanel({
  workOrderId,
  reviewerLabel,
  backupLabel,
  completedByLabel,
  waitingSince,
  canReview,
}: {
  workOrderId: string
  reviewerLabel: string
  backupLabel: string | null
  completedByLabel: string | null
  waitingSince: string | null
  canReview: boolean
}) {
  const [checked, setChecked] = useState(false)
  const [note, setNote] = useState('')
  const [sendBackOpen, setSendBackOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  function approve() {
    startTransition(async () => {
      const result = await approveMaintenanceReviewAction(workOrderId, note)
      if (result.status === 'error') {
        toast.error(result.message ?? 'Could not close the work order.')
      } else {
        announceReviewCountChanged()
        toast.success(result.message ?? 'Approved and closed.')
      }
    })
  }

  function sendBack() {
    if (!reason.trim()) {
      setReasonError('Say what still needs to be done.')
      return
    }
    startTransition(async () => {
      const result = await sendBackMaintenanceReviewAction(workOrderId, reason)
      if (result.status === 'error') {
        setReasonError(result.message ?? 'Could not send it back.')
      } else {
        announceReviewCountChanged()
        setSendBackOpen(false)
        setReason('')
        toast.success(result.message ?? 'Sent back to maintenance.')
      }
    })
  }

  return (
    <section
      aria-labelledby="review-heading"
      className="overflow-hidden rounded-xl bg-amber-50 ring-1 ring-amber-300 dark:bg-amber-950/30 dark:ring-amber-800 print:hidden"
    >
      <div className="flex flex-col gap-3 px-5 py-4">
        <div className="flex items-start gap-2">
          <RiShieldCheckLine className="mt-0.5 size-5 shrink-0 text-amber-700 dark:text-amber-400" />
          <div className="flex flex-col gap-1">
            <h2 id="review-heading" className="text-sm font-semibold">
              {canReview ? 'Waiting for your review' : 'Waiting for review'}
            </h2>
            <p className="text-sm text-foreground/80">
              {completedByLabel ? `${completedByLabel} marked this Completed` : 'Marked Completed'}
              {waitingSince ? ` ${waitingSince}` : ''}.{' '}
              {canReview
                ? 'Check the resolution and state compliance, then close it or send it back.'
                : `${reviewerLabel} closes it after review${backupLabel ? ` (backup: ${backupLabel})` : ''}.`}
            </p>
          </div>
        </div>

        {canReview ? (
          <div className="flex flex-col gap-3 pl-7">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-emerald-700"
                checked={checked}
                onChange={(e) => setChecked(e.target.checked)}
              />
              <span>I checked the fix and it meets state requirements.</span>
            </label>
            <Textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note (optional), added to the work order"
              className="bg-background"
              aria-label="Optional note"
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                onClick={approve}
                disabled={!checked || isPending}
                className="bg-emerald-700 text-white hover:bg-emerald-800"
              >
                {isPending ? 'Saving…' : 'Approve and close'}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setReasonError(null)
                  setSendBackOpen(true)
                }}
                disabled={isPending}
              >
                Send back
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <AlertDialog open={sendBackOpen} onOpenChange={setSendBackOpen}>
        <AlertDialogContent>
          <AlertDialogTitle>Send back to maintenance</AlertDialogTitle>
          <AlertDialogDescription>
            It goes back to In Progress for the person it is assigned to, and
            they are emailed your reason.
          </AlertDialogDescription>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="send-back-reason" className="text-sm font-medium">
              What still needs to be done?
            </label>
            <Textarea
              id="send-back-reason"
              rows={4}
              autoFocus
              value={reason}
              onChange={(e) => {
                setReason(e.target.value)
                if (reasonError) setReasonError(null)
              }}
              aria-invalid={reasonError ? true : undefined}
            />
            {reasonError ? (
              <p className="text-sm text-destructive">{reasonError}</p>
            ) : null}
          </div>
          <AlertDialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSendBackOpen(false)}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={sendBack} disabled={isPending}>
              {isPending ? 'Sending…' : 'Send back'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
