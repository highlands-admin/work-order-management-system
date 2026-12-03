-- Marketing request types with their own questions.
--
-- The marketing team asked (Nov 4, 2026) for request-type-specific questions in
-- place of the one generic brief, starting with Event Flyer and Business Cards,
-- plus an updated list of request types.
--
-- 1. marketing_details holds the answers to a request type's own question set
--    as a flat JSON object keyed by question (see MARKETING_QUESTION_SETS in
--    lib/work-orders/marketing-questions.ts). The application validates the
--    answers; the database only checks the shape, so new question sets need no
--    further migration.
-- 2. New request types: social_media_post, marketing_merch, stationery.
--    monthly_special and informational_flyer keep their keys and are relabeled
--    in the application (Marketing Specials, Marketing Materials), so existing
--    rows are untouched.
-- 3. The generic brief (event name, audience, key message, size/format) is no
--    longer required when the request type answered its own questions. Older
--    business cards, which predate marketing_details, stay exempt.
--
-- No existing row changes, so no trigger needs disabling.
--
-- Rollback outline:
--   restore work_orders_marketing_request_type_valid from
--   20260721120000_marketing_request_type_business_card.sql (after moving any
--   rows on the new types to 'other');
--   restore the four brief constraints from
--   20260626120039_marketing_brief_exempt_business_card.sql (event flyers filed
--   with marketing_details would need their brief backfilled first);
--   alter table public.work_orders drop column marketing_details;

alter table public.work_orders
  add column if not exists marketing_details jsonb;

alter table public.work_orders
  drop constraint if exists work_orders_marketing_details_object;

alter table public.work_orders
  add constraint work_orders_marketing_details_object
    check (
      marketing_details is null
      or jsonb_typeof(marketing_details) = 'object'
    );

-- Request types.
alter table public.work_orders
  drop constraint if exists work_orders_marketing_request_type_valid;

alter table public.work_orders
  add constraint work_orders_marketing_request_type_valid
    check (
      marketing_request_type is null
      or marketing_request_type in (
        'event_flyer', 'monthly_special', 'informational_flyer',
        'social_media_post', 'business_card', 'marketing_merch', 'stationery',
        'other'
      )
    );

-- The generic brief is required only when the request type did not answer its
-- own question set.
alter table public.work_orders
  drop constraint if exists work_orders_marketing_event_name_required,
  drop constraint if exists work_orders_marketing_target_audience_required,
  drop constraint if exists work_orders_marketing_key_message_required,
  drop constraint if exists work_orders_marketing_size_format_required;

alter table public.work_orders
  add constraint work_orders_marketing_event_name_required
    check (
      category <> 'marketing'
      or marketing_request_type = 'business_card'
      or marketing_details is not null
      or marketing_event_name is not null
    ),
  add constraint work_orders_marketing_target_audience_required
    check (
      category <> 'marketing'
      or marketing_request_type = 'business_card'
      or marketing_details is not null
      or coalesce(array_length(marketing_target_audience, 1), 0) >= 1
    ),
  add constraint work_orders_marketing_key_message_required
    check (
      category <> 'marketing'
      or marketing_request_type = 'business_card'
      or marketing_details is not null
      or marketing_key_message is not null
    ),
  add constraint work_orders_marketing_size_format_required
    check (
      category <> 'marketing'
      or marketing_request_type = 'business_card'
      or marketing_details is not null
      or coalesce(array_length(marketing_size_format, 1), 0) >= 1
    );
