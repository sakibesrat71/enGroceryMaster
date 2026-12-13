-- Upgrade existing projects: an unknown price is null, never zero.
create or replace function public.valid_grocery_state(s jsonb) returns boolean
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

