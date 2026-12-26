-- ApplyDirect's lasting copy of private data. Only the server's secret key can reach it.
create table public.app_rows (
  tbl text not null, id text not null,
  data jsonb,                       -- null means the row was deleted
  rev bigint not null, updated_at timestamptz not null default now(),
  primary key (tbl, id)
);
create index app_rows_rev on public.app_rows (rev);
create sequence public.app_rev;
create table public.app_locks (name text primary key, holder text not null, until timestamptz not null);
alter table public.app_rows enable row level security;
alter table public.app_locks enable row level security;
revoke all on public.app_rows, public.app_locks from public, anon, authenticated;
revoke all on sequence public.app_rev from public, anon, authenticated;
grant select, insert, update, delete on public.app_rows, public.app_locks to service_role;
grant usage, select on sequence public.app_rev to service_role;

-- Everything that changed after "since". A first load leaves deleted rows out.
create function public.app_pull(since bigint) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('rev', coalesce(max(r.rev), since), 'rows',
    coalesce(jsonb_agg(jsonb_build_object('t', r.tbl, 'k', r.id, 'd', r.data) order by r.rev) filter (where since > 0 or r.data is not null), '[]'::jsonb))
  from public.app_rows r where r.rev > since
$$;
-- One writer at a time, so revisions always become visible in order. "add" adds to a counter instead of replacing it.
create function public.app_push(changes jsonb) returns void language plpgsql set search_path = '' as $$
declare c jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(727001);
  for c in select value from pg_catalog.jsonb_array_elements(changes) loop
    insert into public.app_rows as r (tbl, id, data, rev) values (c->>'t', c->>'k', nullif(c->'d', 'null'::jsonb), nextval('public.app_rev'))
    on conflict (tbl, id) do update set rev = excluded.rev, updated_at = now(),
      data = case when c ? 'add' then jsonb_set(excluded.data, '{n}', to_jsonb(greatest(0, coalesce((r.data->>'n')::int, 0) + (c->>'add')::int))) else excluded.data end;
  end loop;
end $$;
create function public.app_lock(lock_name text, lock_holder text) returns boolean language plpgsql set search_path = '' as $$
begin
  insert into public.app_locks as l values (lock_name, lock_holder, now() + interval '15 seconds')
  on conflict (name) do update set holder = excluded.holder, until = excluded.until where l.until < now();
  return found;
end $$;
create function public.app_unlock(lock_name text, lock_holder text) returns void language sql set search_path = '' as $$
  delete from public.app_locks where name = lock_name and holder = lock_holder
$$;
revoke execute on function public.app_pull(bigint), public.app_push(jsonb), public.app_lock(text, text), public.app_unlock(text, text) from public, anon, authenticated;
grant execute on function public.app_pull(bigint), public.app_push(jsonb), public.app_lock(text, text), public.app_unlock(text, text) to service_role;
