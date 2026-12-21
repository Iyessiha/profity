-- ============================================================================
-- 0013 — Canonical credit grants and atomic chart-analysis consumption
-- ============================================================================
-- The wallet/ledger from 0003 is the billing source of truth. This migration
-- provisions the Free welcome grant and makes one standard chart analysis an
-- atomic credit spend, with a hard three-per-day Free cap.

alter table signals drop constraint if exists signals_timeframe_check;
alter table signals add constraint signals_timeframe_check
  check (timeframe in ('M1','M2','M3','M4','M5','M6','M10','M12','M15','M20','M30','H1','H2','H3','H4','H6','H8','H12','D1','D2','D3','W1','MN1'));

alter table profiles add column avatar_url text;

alter table checkout_intents
  add column billing_cycle text not null default 'monthly'
    check (billing_cycle in ('monthly', 'annual')),
  add column provider_ref text;
create unique index checkout_intents_provider_ref_idx
  on checkout_intents (provider_ref) where provider_ref is not null;

update tier_allowances
set analyses_monthly = case tier
  when 'free' then 90
  when 'pro' then 150
  when 'elite' then 600
end,
updated_at = now();

create table analysis_daily_usage (
  user_id uuid not null references profiles (id) on delete cascade,
  usage_date date not null default (now() at time zone 'UTC')::date,
  analyses integer not null default 0 check (analyses >= 0),
  primary key (user_id, usage_date)
);

create table analysis_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'completed', 'refunded')),
  daily_counted boolean not null default false,
  usage_date date,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create index analysis_reservations_user_idx on analysis_reservations (user_id, created_at desc);

create table subscription_credit_grants (
  subscription_id uuid not null references subscriptions (id) on delete cascade,
  grant_month date not null,
  created_at timestamptz not null default now(),
  primary key (subscription_id, grant_month)
);

alter table analysis_daily_usage enable row level security;
alter table analysis_reservations enable row level security;
alter table subscription_credit_grants enable row level security;

create policy "read own daily analysis usage"
  on analysis_daily_usage for select using (user_id = auth.uid());
create policy "admins read daily analysis usage"
  on analysis_daily_usage for select using (is_admin());

-- Signup hook. This runs after the existing auth->profile provisioning trigger.
create or replace function grant_free_welcome_credits()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into credit_wallets (user_id) values (new.id) on conflict (user_id) do nothing;
  insert into credit_ledger (user_id, amount, reason)
  values (new.id, 10, 'welcome_free_credits');
  return new;
end;
$$;

create trigger profiles_grant_welcome_credits
  after insert on profiles
  for each row execute function grant_free_welcome_credits();

-- Existing accounts created before this migration receive the same one-time
-- welcome grant. The ledger reason is the idempotency check.
insert into credit_wallets (user_id)
select id from profiles on conflict (user_id) do nothing;

insert into credit_ledger (user_id, amount, reason)
select p.id, 10, 'welcome_free_credits'
from profiles p
where not exists (
  select 1 from credit_ledger l
  where l.user_id = p.id and l.reason = 'welcome_free_credits'
);

create or replace function reserve_analysis_credit(for_user uuid default auth.uid())
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  tier_now subscription_tier;
  reservation_id uuid;
  current_balance integer;
  monthly_limit integer;
  monthly_consumed integer;
  counted_today boolean := false;
  today_utc date := (now() at time zone 'UTC')::date;
begin
  if for_user is null or (auth.uid() is not null and auth.uid() <> for_user and not is_admin()) then
    raise exception 'not authorized to reserve credits for this user' using errcode = '42501';
  end if;

  -- Serialise requests by user so parallel calls cannot exceed the daily cap or
  -- spend the same wallet balance twice.
  perform 1 from profiles where id = for_user for update;
  if not found then return null; end if;

  if exists (select 1 from profiles where id = for_user and is_admin) then
    insert into analysis_reservations (user_id) values (for_user) returning id into reservation_id;
    return reservation_id;
  end if;

  tier_now := current_tier(for_user);
  select analyses_monthly into monthly_limit
  from tier_allowances where tier = tier_now;
  select
    (select count(*) from analysis_usage
      where user_id = for_user and created_at >= date_trunc('month', now()))
    +
    (select count(*) from analysis_reservations
      where user_id = for_user and status = 'pending'
        and created_at >= date_trunc('month', now()))
  into monthly_consumed;
  if coalesce(monthly_consumed, 0) >= coalesce(monthly_limit, 0) then
    return null;
  end if;

  if tier_now = 'free' then
    insert into analysis_daily_usage (user_id, usage_date, analyses)
    values (for_user, today_utc, 0)
    on conflict (user_id, usage_date) do nothing;

    if (select analyses from analysis_daily_usage where user_id = for_user and usage_date = today_utc) >= 3 then
      return null;
    end if;
  end if;

  select balance into current_balance from credit_wallets where user_id = for_user for update;
  if coalesce(current_balance, 0) < 1 then return null; end if;

  insert into credit_ledger (user_id, amount, reason)
  values (for_user, -1, 'standard_chart_analysis');

  if tier_now = 'free' then
    update analysis_daily_usage
      set analyses = analyses + 1
      where user_id = for_user and usage_date = today_utc;
    counted_today := true;
  end if;

  insert into analysis_reservations (user_id, daily_counted, usage_date)
  values (for_user, counted_today, case when counted_today then today_utc else null end)
  returning id into reservation_id;
  return reservation_id;
end;
$$;

create or replace function complete_analysis_reservation(reservation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update analysis_reservations
  set status = 'completed', finished_at = now()
  where id = reservation_id
    and (user_id = auth.uid() or auth.role() = 'service_role')
    and status = 'pending';
  return found;
end;
$$;

create or replace function refund_analysis_reservation(reservation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  reserved_user uuid;
  reservation_date date;
  counted_daily boolean;
begin
  select user_id, usage_date, daily_counted
  into reserved_user, reservation_date, counted_daily
  from analysis_reservations
  where id = reservation_id and status = 'pending'
    and (user_id = auth.uid() or auth.role() = 'service_role')
  for update;
  if not found then return false; end if;

  update analysis_reservations
  set status = 'refunded', finished_at = now()
  where id = reservation_id;

  insert into credit_ledger (user_id, amount, reason)
  values (reserved_user, 1, 'analysis_failed_refund');

  if counted_daily and reservation_date is not null then
    update analysis_daily_usage
    set analyses = greatest(analyses - 1, 0)
    where user_id = reserved_user and usage_date = reservation_date;
  end if;

  return true;
end;
$$;

create or replace function process_subscription_payment(
  p_user_id uuid,
  p_tier subscription_tier,
  p_amount_minor bigint,
  p_currency currency_code,
  p_provider_ref text,
  p_billing_cycle text,
  p_method_label text default 'GeniusPay',
  p_checkout_intent_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  new_payment_id uuid;
  new_subscription_id uuid;
  initial_credits integer;
  period_interval interval;
begin
  if p_user_id is null or p_tier not in ('pro', 'elite')
     or p_amount_minor <= 0 or nullif(p_provider_ref, '') is null
     or p_billing_cycle not in ('monthly', 'annual') then
    raise exception 'invalid subscription payment arguments' using errcode = '22023';
  end if;

  insert into payments (user_id, amount_minor, currency, status, provider,
                        provider_ref, method_label, paid_at)
  values (p_user_id, p_amount_minor, p_currency, 'succeeded', 'geniuspay',
          p_provider_ref, p_method_label, now())
  on conflict (provider, provider_ref) where provider_ref is not null do nothing
  returning id into new_payment_id;

  if new_payment_id is null then
    return jsonb_build_object('duplicate', true);
  end if;

  update subscriptions
  set status = 'cancelled', cancelled_at = now()
  where user_id = p_user_id and status in ('trialing', 'active');

  period_interval := case when p_billing_cycle = 'annual' then interval '1 year' else interval '1 month' end;
  initial_credits := case p_tier when 'pro' then 150 when 'elite' then 600 end;

  insert into subscriptions (user_id, tier, status, amount_minor, currency,
                             current_period_start, current_period_end, provider, provider_ref)
  values (p_user_id, p_tier, 'active', p_amount_minor, p_currency,
          now(), now() + period_interval, 'geniuspay', p_provider_ref)
  returning id into new_subscription_id;

  update payments set subscription_id = new_subscription_id where id = new_payment_id;

  insert into subscription_credit_grants (subscription_id, grant_month)
  values (new_subscription_id, date_trunc('month', now())::date);
  insert into credit_ledger (user_id, amount, reason, payment_id)
  values (p_user_id, initial_credits, 'subscription_initial_grant', new_payment_id);

  if p_checkout_intent_id is not null then
    update checkout_intents
    set completed_at = now()
    where id = p_checkout_intent_id and user_id = p_user_id;
  end if;

  return jsonb_build_object(
    'duplicate', false,
    'payment_id', new_payment_id,
    'subscription_id', new_subscription_id,
    'credits', initial_credits,
    'billing_cycle', p_billing_cycle
  );
end;
$$;

create or replace function grant_monthly_subscription_credits()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  month_start date := date_trunc('month', now())::date;
  granted integer := 0;
begin
  with eligible as (
    select s.id as subscription_id, s.user_id, s.tier,
           case s.tier when 'pro' then 150 when 'elite' then 600 end as credits
    from subscriptions s
    where s.status in ('trialing', 'active')
      and s.current_period_end > now()
      and s.tier in ('pro', 'elite')
  ), new_grants as (
    insert into subscription_credit_grants (subscription_id, grant_month)
    select subscription_id, month_start from eligible
    on conflict do nothing
    returning subscription_id
  ), ledger_entries as (
    insert into credit_ledger (user_id, amount, reason)
    select e.user_id, e.credits, 'subscription_monthly_refill'
    from eligible e
    join new_grants g using (subscription_id)
    returning id
  )
  select count(*)::integer into granted from ledger_entries;
  return granted;
end;
$$;

-- Bring already-active subscriptions into the monthly grant ledger at rollout.
select grant_monthly_subscription_credits();

revoke all on function reserve_analysis_credit(uuid) from public;
revoke all on function complete_analysis_reservation(uuid) from public;
revoke all on function refund_analysis_reservation(uuid) from public;
revoke all on function grant_monthly_subscription_credits() from public;
revoke all on function process_subscription_payment(uuid, subscription_tier, bigint, currency_code, text, text, text, uuid) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function reserve_analysis_credit(uuid) from anon;
    revoke all on function complete_analysis_reservation(uuid) from anon;
    revoke all on function refund_analysis_reservation(uuid) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function reserve_analysis_credit(uuid) to authenticated;
    grant execute on function complete_analysis_reservation(uuid) to authenticated;
    grant execute on function refund_analysis_reservation(uuid) to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function reserve_analysis_credit(uuid) to service_role;
    grant execute on function complete_analysis_reservation(uuid) to service_role;
    grant execute on function refund_analysis_reservation(uuid) to service_role;
    grant execute on function grant_monthly_subscription_credits() to service_role;
    grant execute on function process_subscription_payment(uuid, subscription_tier, bigint, currency_code, text, text, text, uuid) to service_role;
  end if;
end $$;
