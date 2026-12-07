'use client'

import { useState, useTransition } from 'react'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { TableCell, TableRow } from '@/components/ui/table'

import { setMaintenanceReviewerAction } from '../actions'

type Option = { value: string; label: string }

// One community: its Executive Director (reviewer) and backup. Each change
// saves immediately and reverts if the server rejects it.
export function ReviewerRow({
  property,
  name,
  initialReviewerId,
  initialBackupId,
  options,
}: {
  property: string
  name: string
  initialReviewerId: string | null
  initialBackupId: string | null
  options: Option[]
}) {
  const [reviewer, setReviewer] = useState(initialReviewerId ?? '')
  const [backup, setBackup] = useState(initialBackupId ?? '')
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const items = Object.fromEntries(options.map((o) => [o.value, o.label]))

  function save(nextReviewer: string, nextBackup: string) {
    const previous = { reviewer, backup }
    // Clearing the reviewer clears the backup too.
    const finalBackup = nextReviewer ? nextBackup : ''
    setReviewer(nextReviewer)
    setBackup(finalBackup)
    setError(null)
    startTransition(async () => {
      const message = await setMaintenanceReviewerAction({
        property,
        reviewerId: nextReviewer || null,
        backupId: finalBackup || null,
      })
      if (message) {
        setReviewer(previous.reviewer)
        setBackup(previous.backup)
        setError(message)
      }
    })
  }

  function picker(
    value: string,
    onChange: (v: string) => void,
    label: string,
    emptyLabel: string,
    disabled: boolean
  ) {
    return (
      <Select
        items={items}
        value={value}
        disabled={disabled || isPending}
        onValueChange={(v) => onChange(typeof v === 'string' ? v : '')}
      >
        <SelectTrigger size="sm" className="w-64 max-w-full" aria-label={label}>
          <SelectValue placeholder={emptyLabel} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={null}>{emptyLabel}</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }

  return (
    <TableRow>
      <TableCell className="px-4 py-3 font-medium">{name}</TableCell>
      <TableCell className="px-4 py-3">
        {picker(
          reviewer,
          (v) => save(v, backup === v ? '' : backup),
          `Executive Director for ${name}`,
          'Not set (administrators close)',
          false
        )}
        {error ? <p className="mt-1 text-xs text-destructive">{error}</p> : null}
      </TableCell>
      <TableCell className="px-4 py-3">
        {picker(
          backup,
          (v) => save(reviewer, v),
          `Backup for ${name}`,
          'No backup',
          !reviewer
        )}
      </TableCell>
    </TableRow>
  )
}
