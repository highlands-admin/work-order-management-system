'use client'

import {
  RiArchiveLine,
  RiGlobalLine,
  RiBarChartBoxLine,
  RiCheckDoubleLine,
  RiCheckboxCircleLine,
  RiClipboardLine,
  RiFileAddLine,
  RiGroupLine,
  RiInboxLine,
  RiMailAddLine,
  RiMailSendLine,
  RiNotification3Line,
  RiRepeatLine,
  RiShieldCheckLine,
  RiShieldUserLine,
  RiUser3Line,
  RiUserFollowLine,
} from '@remixicon/react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  useEffect,
  useState,
  type ComponentProps,
  type ComponentType,
} from 'react'

import { buttonVariants } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { REVIEW_COUNT_CHANGED_EVENT } from '@/lib/work-orders/review-events'
import { cn } from '@/lib/utils'
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar'

type NavItem = {
  title: string
  href: string
  icon: ComponentType<{ className?: string }>
}

const FILER_ROLES = new Set(['administrator', 'requester'])

const workOrderItems: NavItem[] = [
  { title: 'All Work Orders', href: '/work-orders', icon: RiClipboardLine },
  { title: 'My Work Orders', href: '/work-orders/mine', icon: RiInboxLine },
  {
    title: 'Recurring Schedules',
    href: '/work-orders/recurring',
    icon: RiRepeatLine,
  },
  {
    title: 'State Compliance',
    href: '/work-orders/compliance',
    icon: RiShieldCheckLine,
  },
]

const newWorkOrderItem: NavItem = {
  title: 'New Work Order',
  href: '/work-orders/new',
  icon: RiFileAddLine,
}

const adminItems: NavItem[] = [
  { title: 'Invite', href: '/admin/invite', icon: RiMailAddLine },
  { title: 'Invitations', href: '/admin/invitations', icon: RiMailSendLine },
  { title: 'Users', href: '/admin/users', icon: RiGroupLine },
  { title: 'Approvers', href: '/admin/approvers', icon: RiCheckboxCircleLine },
  {
    title: 'Default Assignees',
    href: '/admin/default-assignees',
    icon: RiUserFollowLine,
  },
  {
    title: 'Maintenance Reviewers',
    href: '/admin/maintenance-reviewers',
    icon: RiShieldUserLine,
  },
]

export function AppSidebar({
  userRole,
  initialReviewCount = null,
  ...props
}: {
  userRole: string | undefined
  // From the server layout, so the review link renders on first paint instead
  // of popping in (and shifting the menu) after a client fetch.
  initialReviewCount?: number | null
} & ComponentProps<typeof Sidebar>) {
  const pathname = usePathname()
  const { isMobile, setOpenMobile } = useSidebar()

  // Unread notification count for the badge. Refetched on navigation (so it
  // updates after the user reads notifications) via the browser client; RLS
  // scopes the count to the signed-in user.
  const [unreadCount, setUnreadCount] = useState(0)
  useEffect(() => {
    let active = true
    const supabase = createClient()
    supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .is('read_at', null)
      .then(({ count }) => {
        if (active) setUnreadCount(count ?? 0)
      })
    return () => {
      active = false
    }
  }, [pathname])

  // Maintenance reviewers (community Executive Directors and backups) get a
  // "My Reviews" link with the count. The RPC returns null for people who
  // review no community, which hides the link. Seeded by the server layout,
  // then refreshed on navigation and whenever a review action finishes.
  const [reviewCount, setReviewCount] = useState<number | null>(
    initialReviewCount
  )
  const [reviewRefresh, setReviewRefresh] = useState(0)
  useEffect(() => {
    const bump = () => setReviewRefresh((n) => n + 1)
    window.addEventListener(REVIEW_COUNT_CHANGED_EVENT, bump)
    return () => window.removeEventListener(REVIEW_COUNT_CHANGED_EVENT, bump)
  }, [])
  useEffect(() => {
    let active = true
    createClient()
      .rpc('my_maintenance_review_count')
      .then(({ data, error }) => {
        if (active && !error) {
          setReviewCount(typeof data === 'number' ? data : null)
        }
      })
    return () => {
      active = false
    }
  }, [pathname, reviewRefresh])

  // Whether to show the Platform group. This only decides the link; the
  // /platform layout checks super admin status on the server.
  const [isSuperAdmin, setIsSuperAdmin] = useState(false)
  useEffect(() => {
    let active = true
    createClient()
      .rpc('is_super_admin')
      .then(({ data }) => {
        if (active) setIsSuperAdmin(data === true)
      })
    return () => {
      active = false
    }
  }, [])

  const canFile = userRole ? FILER_ROLES.has(userRole) : false
  const isAdmin = userRole === 'administrator'
  // The dashboard is an operations overview for administrators and supervisors.
  const isManager = isAdmin || userRole === 'supervisor'

  // Admins reach the queue from the Approvals group ("Approval Queue").
  // Requesters reach it from their My Requests group ("Submissions"), since
  // for them it's a personal tracking view.
  const submissionsItem: NavItem = {
    title: 'Submissions',
    href: '/work-orders/submissions',
    icon: RiCheckDoubleLine,
  }
  // Rejected work orders live in their own view so the queue stays focused on
  // items that still need a decision. RLS scopes the page: admins see all
  // rejections, requesters see only their own.
  const archiveItem: NavItem = {
    title: 'Archive',
    href: '/work-orders/rejected',
    icon: RiArchiveLine,
  }

  // New Work Order is elevated to a CTA button in the header (see below),
  // so it is no longer part of the browsable Work Orders list.
  const workOrderNav = workOrderItems

  // Requesters track their own filed work in a separate "My Requests" group:
  // pending submissions and the rejected archive. Admins get the same two
  // views under Approvals instead, so this group is requester-only.
  const requestsNav: NavItem[] = [submissionsItem, archiveItem]

  // Admin navigation is split by concern: the work-order review lifecycle
  // (pending queue plus rejected archive) and access administration (invites
  // and user roles).
  const approvalsNav: NavItem[] = [
    {
      title: 'Approval Queue',
      href: '/work-orders/submissions',
      icon: RiCheckDoubleLine,
    },
    archiveItem,
  ]
  const userManagementNav = adminItems

  return (
    <Sidebar {...props}>
      <SidebarHeader>
        <Link
          href="/work-orders"
          onClick={() => {
            if (isMobile) setOpenMobile(false)
          }}
          className="font-heading px-2 py-1.5 text-base font-semibold"
        >
          Workflow360
        </Link>
        {/* Gmail-style "Compose" CTA: the primary action gets a prominent,
            elevated button pinned above the navigation rather than sitting as
            one link among many. Only filers can create work orders. */}
        {canFile ? (
          <Link
            href={newWorkOrderItem.href}
            onClick={() => {
              if (isMobile) setOpenMobile(false)
            }}
            className={cn(
              buttonVariants({ size: 'cta' }),
              'mt-1 mb-2 self-start gap-2 shadow-sm'
            )}
          >
            <RiFileAddLine className="size-5" />
            {newWorkOrderItem.title}
          </Link>
        ) : null}
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {isManager ? (
                <NavMenuItem
                  item={{
                    title: 'Dashboard',
                    href: '/dashboard',
                    icon: RiBarChartBoxLine,
                  }}
                  pathname={pathname}
                />
              ) : null}
              <NavMenuItem
                item={{
                  title: 'Notifications',
                  href: '/notifications',
                  icon: RiNotification3Line,
                }}
                pathname={pathname}
                badge={unreadCount}
              />
              <NavMenuItem
                item={{
                  title: 'Profile',
                  href: '/profile',
                  icon: RiUser3Line,
                }}
                pathname={pathname}
              />
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>Work Orders</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {workOrderNav.map((item) => (
                <NavMenuItem key={item.href} item={item} pathname={pathname} />
              ))}
              {reviewCount !== null ? (
                <NavMenuItem
                  item={{
                    title: 'My Reviews',
                    href: '/work-orders/review',
                    icon: RiShieldUserLine,
                  }}
                  pathname={pathname}
                  badge={reviewCount}
                />
              ) : null}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        {canFile && !isAdmin ? (
          <SidebarGroup>
            <SidebarGroupLabel>My Requests</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {requestsNav.map((item) => (
                  <NavMenuItem
                    key={item.href}
                    item={item}
                    pathname={pathname}
                  />
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ) : null}
        {isAdmin ? (
          <SidebarGroup>
            <SidebarGroupLabel>Approvals</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {approvalsNav.map((item) => (
                  <NavMenuItem
                    key={item.href}
                    item={item}
                    pathname={pathname}
                  />
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ) : null}
        {isAdmin ? (
          <SidebarGroup>
            <SidebarGroupLabel>User Management</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {userManagementNav.map((item) => (
                  <NavMenuItem
                    key={item.href}
                    item={item}
                    pathname={pathname}
                  />
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ) : null}
        {isSuperAdmin ? (
          <SidebarGroup>
            <SidebarGroupLabel>Platform</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <NavMenuItem
                  item={{
                    title: 'Organizations',
                    href: '/platform',
                    icon: RiGlobalLine,
                  }}
                  pathname={pathname}
                />
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ) : null}
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  )
}

function NavMenuItem({
  item,
  pathname,
  badge = 0,
}: {
  item: NavItem
  pathname: string
  badge?: number
}) {
  const { isMobile, setOpenMobile } = useSidebar()
  const Icon = item.icon
  // Exact match on /work-orders avoids highlighting the list when on /work-orders/new.
  const isActive =
    pathname === item.href ||
    (item.href !== '/work-orders' && pathname.startsWith(`${item.href}/`))
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={isActive}
        render={
          <Link
            href={item.href}
            onClick={() => {
              // On mobile the sidebar is an overlay sheet; close it on navigation.
              if (isMobile) setOpenMobile(false)
            }}
          />
        }
      >
        <Icon className="size-4" />
        <span>{item.title}</span>
        {badge > 0 ? (
          <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground">
            {badge > 99 ? '99+' : badge}
          </span>
        ) : null}
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}
