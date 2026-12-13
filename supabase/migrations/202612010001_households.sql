-- Run once in the Supabase SQL editor or with `supabase db push`.
create extension if not exists pgcrypto with schema extensions;

create table public.households (
  id uuid primary key default gen_random_uuid(),
  state jsonb not null,
  version bigint not null default 0,
  created_at timestamptz not null default now()
);
create table public.memberships (
  household_id uuid not null references public.households on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  primary key (household_id, user_id),
  unique (user_id)
);
create table public.household_invites (
  household_id uuid primary key references public.households on delete cascade,
  code_hash text not null unique,
  expires_at timestamptz not null
);
create table public.applied_mutations (
  household_id uuid not null references public.households on delete cascade,
  mutation_id uuid not null,
  primary key (household_id, mutation_id)
);
create table public.receipt_requests (
  user_id uuid not null references auth.users on delete cascade,
  requested_at timestamptz not null default now()
);
create index receipt_requests_user_time on public.receipt_requests (user_id, requested_at);

alter table public.households enable row level security;
alter table public.memberships enable row level security;
alter table public.household_invites enable row level security;
alter table public.applied_mutations enable row level security;
alter table public.receipt_requests enable row level security;

create policy own_membership on public.memberships for select to authenticated using (user_id = (select auth.uid()));
create policy member_household on public.households for select to authenticated using (
  exists (select 1 from public.memberships m where m.household_id = households.id and m.user_id = (select auth.uid()))
);
-- No browser write policies: all writes go through checked, transactional RPCs.
grant select on public.households, public.memberships to authenticated;
revoke all on public.household_invites, public.applied_mutations, public.receipt_requests from anon, authenticated;

create function public.valid_grocery_state(s jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare c jsonb; i jsonb; p jsonb; category_ids text[] := '{}'; item_ids text[] := '{}'; purchase_ids text[] := '{}'; category_names text[] := '{}';
begin
  if s is null or jsonb_typeof(s) <> 'object' or octet_length(s::text) > 2000000 then return false; end if;
  if jsonb_typeof(s->'categories') is distinct from 'array' or jsonb_typeof(s->'items') is distinct from 'array' or jsonb_typeof(s->'purchases') is distinct from 'array' then return false; end if;
  if coalesce(s->>'currency', '') not in ('AUD','USD','GBP','EUR','BDT','CAD','NZD','INR') then return false; end if;
  if jsonb_array_length(s->'categories') not between 1 and 100 or jsonb_array_length(s->'items') > 2000 or jsonb_array_length(s->'purchases') > 10000 then return false; end if;
  for c in select * from jsonb_array_elements(s->'categories') loop
    if coalesce(length(c->>'id'),0) not between 1 and 120 or coalesce(length(trim(c->>'name')),0) not between 1 and 60 or coalesce(c->>'color','') !~ '^#[0-9a-fA-F]{6}$' then return false; end if;
    if c->>'id' = any(category_ids) or lower(trim(c->>'name')) = any(category_names) then return false; end if;
    category_ids := array_append(category_ids, c->>'id');
    category_names := array_append(category_names, lower(trim(c->>'name')));
  end loop;
  for i in select * from jsonb_array_elements(s->'items') loop
    if coalesce(length(i->>'id'),0) not between 1 and 120 or coalesce(length(trim(i->>'name')),0) not between 1 and 120 then return false; end if;
    if i->>'id' = any(item_ids) or not coalesce(i->>'categoryId' = any(category_ids),false) or jsonb_typeof(i->'bought') is distinct from 'boolean' then return false; end if;
    if coalesce(length(i->>'quantity'),0) not between 1 and 60 or jsonb_typeof(i->'createdAt') is distinct from 'string' then return false; end if;
    if i->'repeatDays' <> 'null'::jsonb and (i->>'repeatDays' !~ '^\d+$' or (i->>'repeatDays')::int not between 1 and 365) then return false; end if;
    if i->>'nextDue' is not null then perform (i->>'nextDue')::timestamptz; end if;
    item_ids := array_append(item_ids, i->>'id');
  end loop;
  for p in select * from jsonb_array_elements(s->'purchases') loop
    if coalesce(length(p->>'id'),0) not between 1 and 150 or p->>'id' = any(purchase_ids) then return false; end if;
    if coalesce(length(trim(p->>'store')),0) not between 1 and 100 or coalesce(length(trim(p->>'name')),0) not between 1 and 120 then return false; end if;
    if p->'cents' is distinct from 'null'::jsonb and (coalesce(p->>'cents','') !~ '^\d+$' or (p->>'cents')::bigint > 100000000) then return false; end if;
    if coalesce(length(p->>'itemId'),0) not between 1 and 120 or coalesce(length(p->>'categoryId'),0) not between 1 and 120 or coalesce(length(p->>'quantity'),0) not between 1 and 60 then return false; end if;
    if p->>'boughtAt' is null then return false; end if;
    perform (p->>'boughtAt')::timestamptz;
    purchase_ids := array_append(purchase_ids, p->>'id');
  end loop;
  for i in select * from jsonb_array_elements(s->'items') loop
    if (i->>'bought')::boolean and not exists (select 1 from jsonb_array_elements(s->'purchases') as saved(value) where saved.value->>'itemId' = i->>'id') then return false; end if;
  end loop;
  return true;
exception when others then return false;
end $$;

create function public.create_household(p_state jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare new_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not public.valid_grocery_state(p_state) then raise exception 'Invalid household data'; end if;
  if exists (select 1 from public.memberships where user_id = auth.uid()) then raise exception 'You already belong to a household'; end if;
  insert into public.households(state) values(p_state) returning id into new_id;
  insert into public.memberships(household_id,user_id) values(new_id,auth.uid());
  return new_id;
end $$;

create function public.new_invite(p_household uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare invite text;
begin
  perform 1 from public.households where id = p_household for update;
  if not exists (select 1 from public.memberships where household_id = p_household and user_id = auth.uid()) then raise exception 'Household access denied'; end if;
  if (select count(*) from public.memberships where household_id = p_household) >= 2 then raise exception 'This household already has two members'; end if;
  invite := encode(extensions.gen_random_bytes(16),'hex');
  insert into public.household_invites(household_id,code_hash,expires_at)
    values(p_household,encode(extensions.digest(invite,'sha256'),'hex'),now()+interval '24 hours')
    on conflict(household_id) do update set code_hash = excluded.code_hash, expires_at = excluded.expires_at;
  return invite;
end $$;

create function public.join_household(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if exists (select 1 from public.memberships where user_id = auth.uid()) then raise exception 'You already belong to a household'; end if;
  select household_id into target from public.household_invites where code_hash = encode(extensions.digest(trim(p_code),'sha256'),'hex') and expires_at > now();
  if target is null then raise exception 'Invite is invalid or expired'; end if;
  perform 1 from public.households where id = target for update;
  -- Recheck the invite after taking the household lock to avoid reuse races.
  if not exists(select 1 from public.household_invites where household_id = target and code_hash = encode(extensions.digest(trim(p_code),'sha256'),'hex') and expires_at > now()) then raise exception 'Invite has already been used'; end if;
  if (select count(*) from public.memberships where household_id = target) >= 2 then raise exception 'Household is full'; end if;
  insert into public.memberships(household_id,user_id) values(target,auth.uid());
  delete from public.household_invites where household_id = target;
  return target;
end $$;

create function public.save_household(p_household uuid, p_version bigint, p_state jsonb, p_mutation uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare current_row public.households;
begin
  if not exists (select 1 from public.memberships where household_id = p_household and user_id = auth.uid()) then raise exception 'Household access denied'; end if;
  select * into current_row from public.households where id = p_household for update;
  if exists (select 1 from public.applied_mutations where household_id = p_household and mutation_id = p_mutation) then
    return jsonb_build_object('applied',true,'state',current_row.state,'version',current_row.version);
  end if;
  if current_row.version <> p_version then return jsonb_build_object('applied',false); end if;
  if not public.valid_grocery_state(p_state) then raise exception 'Invalid grocery data'; end if;
  if current_row.state->>'currency' <> p_state->>'currency' and jsonb_array_length(current_row.state->'purchases') > 0 then raise exception 'Cannot change currency after purchases'; end if;
  -- History is append-only; a stale or modified client cannot rewrite old prices.
  if exists (select 1 from jsonb_array_elements(current_row.state->'purchases') p where not (p_state->'purchases' @> jsonb_build_array(p))) then raise exception 'Purchase history cannot be overwritten'; end if;
  update public.households set state = p_state, version = version + 1 where id = p_household returning * into current_row;
  insert into public.applied_mutations values(p_household,p_mutation);
  return jsonb_build_object('applied',true,'state',current_row.state,'version',current_row.version);
end $$;

create function public.reserve_receipt_scan(p_household uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.memberships where household_id = p_household and user_id = auth.uid()) then raise exception 'Household access denied'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
  if (select count(*) from public.receipt_requests where user_id = auth.uid() and requested_at > now() - interval '1 hour') >= 20 then return false; end if;
  insert into public.receipt_requests(user_id) values(auth.uid());
  delete from public.receipt_requests where requested_at < now() - interval '2 days';
  return true;
end $$;

revoke execute on function public.valid_grocery_state(jsonb) from public, anon, authenticated;
revoke execute on function public.create_household(jsonb), public.new_invite(uuid), public.join_household(text), public.save_household(uuid,bigint,jsonb,uuid), public.reserve_receipt_scan(uuid) from public, anon;
grant execute on function public.create_household(jsonb), public.new_invite(uuid), public.join_household(text), public.save_household(uuid,bigint,jsonb,uuid), public.reserve_receipt_scan(uuid) to authenticated;
alter publication supabase_realtime add table public.households;
