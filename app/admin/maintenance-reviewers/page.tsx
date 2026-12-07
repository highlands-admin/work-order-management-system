import type { Metadata } from 'next'

import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { createClient } from '@/lib/supabase/server'
import {
  fetchAssignableUsers,
  formatAssigneeLabel,
} from '@/lib/work-orders/assignable-users'
import { getProperties } from '@/lib/work-orders/fetch-properties'
import { getMaintenanceReviewers } from '@/lib/work-orders/maintenance-review'

import { ReviewerRow } from './reviewer-row'

export const metadata: Metadata = { title: 'Maintenance Reviewers' }

export default async function MaintenanceReviewersPage() {
  const supabase = await createClient()
  const [users, reviewers, properties] = await Promise.all([
    fetchAssignableUsers(supabase),
    getMaintenanceReviewers(supabase),
    getProperties(),
  ])

  const options = users
    .map((u) => ({ value: u.user_id, label: formatAssigneeLabel(u) }))
    .sort((a, b) => a.label.localeCompare(b.label))
  const byProperty = new Map(reviewers.map((r) => [r.property, r]))
  const communities = properties
    .filter((p) => p.isActive || byProperty.has(p.key))
    .sort((a, b) => a.name.localeCompare(b.name))

  const head = 'px-4 text-xs uppercase tracking-wide text-muted-foreground'

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-heading text-2xl font-semibold">
          Maintenance Reviewers
        </h1>
        <p className="text-sm text-muted-foreground">
          Who closes each community&apos;s maintenance work orders. When
          maintenance marks one Completed, it waits for this person, who is
          emailed and either closes it or sends it back. The backup can do the
          same and is emailed about anything waiting more than two days.
          Communities with nobody set keep the old rule: administrators close.
        </p>
      </div>

      <div className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10 shadow-md dark:shadow-none">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className={head}>Community</TableHead>
              <TableHead className={head}>Executive Director</TableHead>
              <TableHead className={head}>Backup</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {communities.map((p) => (
              <ReviewerRow
                key={p.key}
                property={p.key}
                name={p.name}
                initialReviewerId={byProperty.get(p.key)?.reviewer_id ?? null}
                initialBackupId={byProperty.get(p.key)?.backup_id ?? null}
                options={options}
              />
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
