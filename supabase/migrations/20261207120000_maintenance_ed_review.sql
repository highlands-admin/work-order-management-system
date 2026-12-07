-- Maintenance work orders are closed by the community's Executive Director.
--
-- Agreed flow (Dec 7, 2026): anyone reports a maintenance issue, the
-- maintenance lead assigns a technician, the technician fixes it and marks it
-- Completed with the resolution. The work order then waits for the community's
-- reviewer (its Executive Director, or a backup), who either closes it or sends
-- it back to In Progress with a reason. Maintenance can no longer close its own
-- work, and "Validated by" records the person who actually closed it.
--
-- 1. maintenance_reviewers: one row per community (property) naming the
--    reviewer and an optional backup. Administrators manage it at
--    /admin/maintenance-reviewers.
-- 2. work_orders.reviewer_id / completed_by / review_requested_at: who the
--    work order is waiting on, who marked it Completed, and since when.
-- 3. enforce_maintenance_review (BEFORE UPDATE): routes a maintenance work
--    order to its reviewer when it reaches Completed, and allows the move to
--    Closed only for that community's reviewer or backup (from Completed), or
--    an organization owner (from any status). Communities with no reviewer set
--    keep the old rule: administrators close. Applies to the maintenance
--    category only, and only going forward: a work order that was already
--    Completed before this change (review_requested_at is null) is not sent for
--    review and closes under the old rules.
-- 4. An update policy so a reviewer whose role is not administrator (and who is
--    not the creator or assignee) can close or send back completed work.
--
-- Rollback outline:
--   drop policy "Maintenance reviewers can review completed work" on public.work_orders;
--   drop trigger work_orders_enforce_maintenance_review on public.work_orders;
--   drop function public.enforce_maintenance_review();
--   drop function public.is_maintenance_reviewer(uuid, text);
--   drop function public.my_maintenance_review_count();
--   drop function public.maintenance_reviews_pending();
--   alter table public.work_orders drop column reviewer_id, drop column completed_by,
--     drop column review_requested_at;
--   drop table public.maintenance_reviewers;
--   drop function public.enforce_maintenance_reviewer_same_org();

-- ── 1. maintenance_reviewers ────────────────────────────────────────────────

create table public.maintenance_reviewers (
  organization_id uuid        not null default public.current_org_id()
                                references public.organizations(id) on delete cascade,
  property        text        not null,
  reviewer_id     uuid        not null references auth.users(id) on delete cascade,
  backup_id       uuid        references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  primary key (organization_id, property),
  foreign key (organization_id, property)
    references public.properties(organization_id, key) on delete cascade,
  check (backup_id is null or backup_id <> reviewer_id)
);

create index maintenance_reviewers_reviewer_id_idx on public.maintenance_reviewers (reviewer_id);
create index maintenance_reviewers_backup_id_idx on public.maintenance_reviewers (backup_id);

create trigger maintenance_reviewers_set_updated_at
  before update on public.maintenance_reviewers
  for each row execute function public.set_updated_at();

-- Reviewer and backup must belong to the row's organization.
create or replace function public.enforce_maintenance_reviewer_same_org()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.user_roles ur
    where ur.user_id = new.reviewer_id and ur.organization_id = new.organization_id
  ) or (
    new.backup_id is not null and not exists (
      select 1 from public.user_roles ur
      where ur.user_id = new.backup_id and ur.organization_id = new.organization_id
    )
  ) then
    raise exception 'Reviewers must belong to the same organization'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_maintenance_reviewer_same_org() from public, anon, authenticated;

create trigger maintenance_reviewers_enforce_same_org
  before insert or update on public.maintenance_reviewers
  for each row execute function public.enforce_maintenance_reviewer_same_org();

alter table public.maintenance_reviewers enable row level security;

grant select, insert, update, delete on public.maintenance_reviewers to authenticated;

-- Everyone in the organization may see who reviews each community (the work
-- order page names the reviewer). Only administrators change it.
create policy "maintenance_reviewers_select_org"
  on public.maintenance_reviewers for select
  to authenticated
  using (organization_id = (select public.current_org_id()));

create policy "maintenance_reviewers_insert_admin"
  on public.maintenance_reviewers for insert
  to authenticated
  with check (
    organization_id = (select public.current_org_id())
    and public.current_user_role() = 'administrator'
  );

create policy "maintenance_reviewers_update_admin"
  on public.maintenance_reviewers for update
  to authenticated
  using (
    organization_id = (select public.current_org_id())
    and public.current_user_role() = 'administrator'
  )
  with check (
    organization_id = (select public.current_org_id())
    and public.current_user_role() = 'administrator'
  );

create policy "maintenance_reviewers_delete_admin"
  on public.maintenance_reviewers for delete
  to authenticated
  using (
    organization_id = (select public.current_org_id())
    and public.current_user_role() = 'administrator'
  );

-- ── 2. work_orders columns ──────────────────────────────────────────────────

alter table public.work_orders
  add column reviewer_id uuid references auth.users(id) on delete set null,
  add column completed_by uuid references auth.users(id) on delete set null,
  add column review_requested_at timestamptz;

comment on column public.work_orders.reviewer_id is
  'Maintenance only: the community reviewer this Completed work order is waiting on. Cleared when it leaves Completed for an active status.';
comment on column public.work_orders.completed_by is
  'Maintenance only: who marked the work order Completed. Sending it back returns it to this person.';
comment on column public.work_orders.review_requested_at is
  'Maintenance only: when the work order reached Completed and started waiting for review.';

create index work_orders_awaiting_review_idx
  on public.work_orders (organization_id, property)
  where category = 'maintenance' and status = 'done'
    and review_requested_at is not null;

-- ── helpers ─────────────────────────────────────────────────────────────────

-- Whether the caller reviews maintenance for a community (as reviewer or backup).
create or replace function public.is_maintenance_reviewer(p_org uuid, p_property text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.maintenance_reviewers mr
    where mr.organization_id = p_org
      and mr.property = p_property
      and auth.uid() in (mr.reviewer_id, mr.backup_id)
  );
$$;

revoke all on function public.is_maintenance_reviewer(uuid, text) from public, anon;
grant execute on function public.is_maintenance_reviewer(uuid, text) to authenticated;

-- How many maintenance work orders are waiting for the caller's review, or
-- null when the caller reviews no community (so the app can hide the link).
create or replace function public.my_maintenance_review_count()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not exists (
      select 1 from public.maintenance_reviewers mr
      where mr.organization_id = public.current_org_id()
        and auth.uid() in (mr.reviewer_id, mr.backup_id)
    ) then null
    else (
      select count(*)::integer
      from public.work_orders w
      join public.maintenance_reviewers mr
        on mr.organization_id = w.organization_id and mr.property = w.property
      where w.organization_id = public.current_org_id()
        and w.category = 'maintenance'
        and w.status = 'done'
        and w.review_requested_at is not null
        and auth.uid() in (mr.reviewer_id, mr.backup_id)
    )
  end;
$$;

revoke all on function public.my_maintenance_review_count() from public, anon;
grant execute on function public.my_maintenance_review_count() to authenticated;

-- Every maintenance work order waiting for review, with the reviewer's and
-- backup's contact details, for the daily summary email. Service role only.
create or replace function public.maintenance_reviews_pending()
returns table (
  work_order_id       uuid,
  work_order_code     text,
  title               text,
  property            text,
  property_name       text,
  unit_number         text,
  is_recurring        boolean,
  review_requested_at timestamptz,
  reviewer_email      text,
  reviewer_first_name text,
  backup_email        text,
  backup_first_name   text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    w.id, w.work_order_code, w.title, w.property, p.name, w.unit_number,
    w.recurring_work_order_id is not null,
    w.review_requested_at,
    ru.email::text, ru.raw_user_meta_data ->> 'first_name',
    bu.email::text, bu.raw_user_meta_data ->> 'first_name'
  from public.work_orders w
  join public.maintenance_reviewers mr
    on mr.organization_id = w.organization_id and mr.property = w.property
  left join public.properties p
    on p.organization_id = w.organization_id and p.key = w.property
  join auth.users ru on ru.id = mr.reviewer_id
  left join auth.users bu on bu.id = mr.backup_id
  where w.category = 'maintenance' and w.status = 'done'
    and w.review_requested_at is not null
  order by w.review_requested_at;
$$;

revoke all on function public.maintenance_reviews_pending() from public, anon, authenticated;
grant execute on function public.maintenance_reviews_pending() to service_role;

-- ── 3. the rule ─────────────────────────────────────────────────────────────

create or replace function public.enforce_maintenance_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_reviewer uuid;
  v_backup   uuid;
begin
  if new.category <> 'maintenance' and old.category <> 'maintenance' then
    return new;
  end if;

  select mr.reviewer_id, mr.backup_id
    into v_reviewer, v_backup
  from public.maintenance_reviewers mr
  where mr.organization_id = new.organization_id
    and mr.property = new.property;

  -- Reaching Completed: start waiting on the community's reviewer.
  if new.status = 'done' and old.status is distinct from 'done' then
    new.completed_by := coalesce(v_uid, new.updated_by);
    new.review_requested_at := now();
    new.reviewer_id := v_reviewer;
    if v_reviewer is not null and v_reviewer is distinct from v_uid then
      insert into public.notifications (user_id, type, title, body, work_order_id)
      values (
        v_reviewer, 'review_requested', 'Work order ready for your review',
        coalesce(new.work_order_code, '') || ' · ' || coalesce(new.title, ''),
        new.id
      );
    end if;
  elsif new.status not in ('done', 'closed') then
    -- Sent back or reopened: no longer waiting on anyone.
    new.reviewer_id := null;
    new.review_requested_at := null;
  end if;

  if new.status = 'closed' and old.status is distinct from 'closed' then
    -- Jobs running as the service role are not people closing work.
    if v_uid is null then
      return new;
    end if;

    -- Organization owners may close directly, and are recorded as validator.
    if public.is_org_owner() then
      new.validated_by := v_uid;
      return new;
    end if;

    -- Completed before this rule existed: closes under the old rules.
    if old.status = 'done' and old.review_requested_at is null then
      return new;
    end if;

    -- No reviewer set for this community yet: administrators close, as before.
    if v_reviewer is null then
      if public.current_user_role() is distinct from 'administrator' then
        raise exception 'Only an administrator can close this maintenance work order.'
          using errcode = '42501';
      end if;
      return new;
    end if;

    if v_uid is distinct from v_reviewer and v_uid is distinct from v_backup then
      raise exception 'Only the community''s Executive Director can close a maintenance work order. Mark it Completed and it will be sent for review.'
        using errcode = '42501';
    end if;

    if old.status is distinct from 'done' then
      raise exception 'Mark the work order Completed first. The Executive Director closes it after review.'
        using errcode = '42501';
    end if;

    new.validated_by := v_uid;
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_maintenance_review() from public, anon, authenticated;

-- Named to run before work_orders_enforce_update_columns, which then sees the
-- validated_by value set here.
create trigger work_orders_enforce_maintenance_review
  before update on public.work_orders
  for each row execute function public.enforce_maintenance_review();

-- ── 4. reviewers may act on completed work ──────────────────────────────────

create policy "Maintenance reviewers can review completed work"
  on public.work_orders for update
  to authenticated
  using (
    organization_id = (select public.current_org_id())
    and category = 'maintenance'
    and status = 'done'
    and public.is_maintenance_reviewer(organization_id, property)
  )
  with check (
    organization_id = (select public.current_org_id())
    and updated_by = auth.uid()
    and category = 'maintenance'
    and status in ('done', 'in_progress', 'closed')
    and public.is_maintenance_reviewer(organization_id, property)
  );
