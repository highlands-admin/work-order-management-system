'use client'

import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { formatDateTime, formatRelative } from '@/lib/datetime/format'
import { announceReviewCountChanged } from '@/lib/work-orders/review-events'

import { approveMaintenanceReviewsAction } from '../actions'

export type ReviewItem = {
  id: string
  code: string
  title: string
  community: string
  unit: string | null
  resolution: string | null
  completedBy: string | null
  waitingSince: string
  isRecurring: boolean
  asBackup: boolean
}

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000

// The reviewer's list. Each row opens the work order for a full review; rows can
// also be selected and closed together, which suits routine recurring jobs.
export function ReviewList({
  items,
  timeZone,
}: {
  items: ReviewItem[]
  timeZone: string
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [confirmed, setConfirmed] = useState(false)
  const [isPending, startTransition] = useTransition()
  // Captured once so the overdue flag is stable during render.
  const [now] = useState(() => Date.now())

  if (items.length === 0) {
    return (
      <div className="rounded-xl bg-card p-6 text-sm text-muted-foreground ring-1 ring-foreground/10 shadow-md dark:shadow-none">
        Nothing is waiting for your review.
      </div>
    )
  }

  const recurringIds = items.filter((i) => i.isRecurring).map((i) => i.id)
  const allSelected = selected.size === items.length

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function approveSelected() {
    const ids = Array.from(selected)
    startTransition(async () => {
      const result = await approveMaintenanceReviewsAction(ids)
      if (result.closed) {
        toast.success(
          `Closed ${result.closed} work order${result.closed === 1 ? '' : 's'}.`
        )
      }
      if (result.failed) {
        toast.error(
          `${result.failed} could not be closed${result.message ? `: ${result.message}` : '.'}`
        )
      }
      announceReviewCountChanged()
      setSelected(new Set())
      setConfirmed(false)
    })
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-card px-4 py-3 ring-1 ring-foreground/10 shadow-md dark:shadow-none">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            setSelected(allSelected ? new Set() : new Set(items.map((i) => i.id)))
          }
        >
          {allSelected ? 'Clear selection' : 'Select all'}
        </Button>
        {recurringIds.length ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setSelected(new Set(recurringIds))}
          >
            Select recurring ({recurringIds.length})
          </Button>
        ) : null}
        <span className="text-sm text-muted-foreground">
          {selected.size} selected
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 shrink-0 accent-emerald-700"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              disabled={selected.size === 0}
            />
            I checked these and they meet state requirements
          </label>
          <Button
            type="button"
            size="sm"
            onClick={approveSelected}
            disabled={selected.size === 0 || !confirmed || isPending}
            className="bg-emerald-700 text-white hover:bg-emerald-800"
          >
            {isPending ? 'Closing…' : `Approve and close (${selected.size})`}
          </Button>
        </div>
      </div>

      <ul className="flex flex-col gap-2">
        {items.map((item) => {
          const late = now - new Date(item.waitingSince).getTime() > THREE_DAYS_MS
          return (
            <li
              key={item.id}
              className="flex gap-3 rounded-xl bg-card px-4 py-3 ring-1 ring-foreground/10 shadow-sm dark:shadow-none"
            >
              <input
                type="checkbox"
                className="mt-1 size-4 shrink-0 accent-emerald-700"
                checked={selected.has(item.id)}
                onChange={() => toggle(item.id)}
                aria-label={`Select ${item.code}`}
              />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <Link
                    href={`/work-orders/${item.id}`}
                    className="min-w-0 font-medium hover:underline"
                  >
                    <span className="mr-2 text-xs font-semibold tabular-nums text-muted-foreground">
                      {item.code}
                    </span>
                    {item.title}
                  </Link>
                  <span
                    className={
                      late
                        ? 'text-xs font-semibold text-rose-700 dark:text-rose-400'
                        : 'text-xs text-muted-foreground'
                    }
                    title={formatDateTime(item.waitingSince, timeZone)}
                    suppressHydrationWarning
                  >
                    Completed {formatRelative(item.waitingSince, timeZone)}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {[
                    item.community,
                    item.unit,
                    item.completedBy ? `Completed by ${item.completedBy}` : null,
                    item.isRecurring ? 'Recurring' : null,
                    item.asBackup ? 'You are the backup' : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {item.resolution ? (
                  <p className="line-clamp-2 text-sm text-foreground/80">
                    {item.resolution}
                  </p>
                ) : null}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
