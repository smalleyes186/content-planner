-- 夥伴課表：資料庫設定
-- 在 Supabase 的 SQL Editor 整段貼上執行。最下面會顯示「管理密碼」，請存好。
-- 忘記管理密碼時，再執行一次就會換一組新的，夥伴和課表資料都會保留。

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists timetable; -- 不對外開放，網頁只能透過下面的函式存取
revoke all on schema timetable from public;

create table if not exists timetable.settings (
  id boolean primary key default true check (id),
  admin_hash text not null,
  invite_code text not null
);
create table if not exists timetable.members (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  pass_hash text not null,
  created_at timestamptz not null default now()
);
create unique index if not exists members_name on timetable.members (lower(name));
create table if not exists timetable.tasks (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references timetable.members on delete cascade,
  day date not null,
  start_min int not null,
  end_min int not null,
  title text not null check (char_length(title) between 1 and 60),
  done boolean not null default false,
  check (start_min >= 0 and end_min <= 1440 and start_min < end_min)
);
create index if not exists tasks_member_day on timetable.tasks (member_id, day);
create index if not exists tasks_day on timetable.tasks (day);
create table if not exists timetable.sessions (
  token_hash bytea primary key,
  member_id uuid references timetable.members on delete cascade, -- 空值代表管理人
  expires_at timestamptz not null
);
create table if not exists timetable.attempts (
  who text primary key,
  fails int not null,
  last_at timestamptz not null
);

-- ---------- 內部函式 ----------
create or replace function timetable.hash_token(t text) returns bytea
language sql immutable set search_path = '' as
$$ select extensions.digest(coalesce(t, ''), 'sha256') $$;

create or replace function timetable.new_session(p_member uuid) returns text
language plpgsql set search_path = '' as $$
declare t text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  delete from timetable.sessions where expires_at < now();
  insert into timetable.sessions values (timetable.hash_token(t), p_member, now() + interval '60 days');
  return t;
end $$;

create or replace function timetable.session(p_token text) returns timetable.sessions
language plpgsql stable set search_path = '' as $$
declare s timetable.sessions;
begin
  select * into s from timetable.sessions
   where token_hash = timetable.hash_token(p_token) and expires_at > now();
  if not found then raise exception 'AUTH'; end if;
  return s;
end $$;

create or replace function timetable.need_member(p_token text) returns uuid
language plpgsql stable set search_path = '' as $$
declare s timetable.sessions := timetable.session(p_token);
begin
  if s.member_id is null then raise exception 'AUTH'; end if;
  return s.member_id;
end $$;

create or replace function timetable.need_admin(p_token text) returns void
language plpgsql stable set search_path = '' as $$
declare s timetable.sessions := timetable.session(p_token);
begin
  if s.member_id is not null then raise exception 'AUTH'; end if;
end $$;

-- 連續輸錯 8 次，鎖 5 分鐘
create or replace function timetable.locked(p_who text) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from timetable.attempts
    where who = p_who and fails >= 8 and last_at > now() - interval '5 minutes') $$;

create or replace function timetable.note_attempt(p_who text, p_ok boolean) returns void
language plpgsql set search_path = '' as $$
begin
  if p_ok then
    delete from timetable.attempts where who = p_who;
  else
    insert into timetable.attempts as a values (p_who, 1, now())
    on conflict (who) do update set
      fails = case when a.last_at < now() - interval '5 minutes' then 1 else a.fails + 1 end,
      last_at = now();
  end if;
end $$;

create or replace function timetable.tidy(t text) returns text
language sql immutable set search_path = '' as
$$ select btrim(regexp_replace(coalesce(t, ''), '\s+', ' ', 'g')) $$;

-- ---------- 夥伴 ----------
create or replace function public.tt_register(p_code text, p_name text, p_password text) returns json
language plpgsql security definer set search_path = '' as $$
declare n text := timetable.tidy(p_name); m uuid;
begin
  if not exists (select 1 from timetable.settings where invite_code = p_code) then
    return json_build_object('error', '邀請連結無效，請向管理人索取新的連結');
  end if;
  if char_length(n) not between 1 and 20 then
    return json_build_object('error', '名字請填 1 到 20 個字');
  end if;
  if char_length(coalesce(p_password, '')) < 6 or octet_length(p_password) > 72 then
    return json_build_object('error', '密碼至少 6 個字，最多 72 個英數字');
  end if;
  insert into timetable.members (name, pass_hash)
  values (n, extensions.crypt(p_password, extensions.gen_salt('bf', 8)))
  on conflict do nothing returning id into m;
  if m is null then
    return json_build_object('error', '這個名字已經有人用了。是你的話請改按「登入」，不是的話請換一個名字');
  end if;
  return json_build_object('token', timetable.new_session(m), 'name', n);
end $$;

create or replace function public.tt_login(p_name text, p_password text) returns json
language plpgsql security definer set search_path = '' as $$
declare m timetable.members; k text;
begin
  select * into m from timetable.members where lower(name) = lower(timetable.tidy(p_name));
  if not found then return json_build_object('error', '名字或密碼不對'); end if;
  k := m.id::text;
  if timetable.locked(k) then return json_build_object('error', '輸錯太多次，請 5 分鐘後再試'); end if;
  if m.pass_hash is distinct from extensions.crypt(coalesce(p_password, ''), m.pass_hash) then
    perform timetable.note_attempt(k, false);
    return json_build_object('error', '名字或密碼不對');
  end if;
  perform timetable.note_attempt(k, true);
  return json_build_object('token', timetable.new_session(m.id), 'name', m.name);
end $$;

create or replace function public.tt_logout(p_token text) returns void
language sql security definer set search_path = '' as
$$ delete from timetable.sessions where token_hash = timetable.hash_token(p_token) $$;

-- 夥伴只看得到自己；管理人可以指定看誰
create or replace function public.tt_week(p_token text, p_from date, p_member uuid default null) returns json
language plpgsql stable security definer set search_path = '' as $$
declare s timetable.sessions := timetable.session(p_token); m uuid := coalesce(s.member_id, p_member);
begin
  return json_build_object(
    'name', (select name from timetable.members where id = m),
    'tasks', coalesce((select json_agg(json_build_object('id', id, 'day', day, 'start', start_min,
        'end', end_min, 'title', title, 'done', done) order by day, start_min, end_min, title)
      from timetable.tasks where member_id = m and day between p_from and p_from + 6), '[]'::json),
    'titles', coalesce((select json_agg(title) from (select title from timetable.tasks
        where member_id = m group by title order by max(day) desc, title limit 30) x), '[]'::json));
end $$;

create or replace function public.tt_add(p_token text, p_days date[], p_start int, p_end int, p_title text) returns void
language plpgsql security definer set search_path = '' as $$
declare m uuid := timetable.need_member(p_token);
begin
  if cardinality(p_days) > 7 or (select count(*) from timetable.tasks
      where member_id = m and day = any (p_days)) > 300 then
    raise exception 'LIMIT';
  end if;
  insert into timetable.tasks (member_id, day, start_min, end_min, title)
  select m, d, p_start, p_end, timetable.tidy(p_title) from (select distinct unnest(p_days) d) x;
end $$;

create or replace function public.tt_edit(p_token text, p_id uuid, p_day date, p_start int, p_end int, p_title text) returns void
language plpgsql security definer set search_path = '' as $$
declare m uuid := timetable.need_member(p_token);
begin
  update timetable.tasks set day = p_day, start_min = p_start, end_min = p_end, title = timetable.tidy(p_title)
   where id = p_id and member_id = m;
end $$;

create or replace function public.tt_done(p_token text, p_id uuid, p_done boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare m uuid := timetable.need_member(p_token);
begin
  update timetable.tasks set done = p_done where id = p_id and member_id = m;
end $$;

create or replace function public.tt_delete(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m uuid := timetable.need_member(p_token);
begin
  delete from timetable.tasks where id = p_id and member_id = m;
end $$;

-- 把上一週複製到 p_from 這週，已經有的不重複加
create or replace function public.tt_copy_week(p_token text, p_from date) returns int
language plpgsql security definer set search_path = '' as $$
declare m uuid := timetable.need_member(p_token); n int;
begin
  insert into timetable.tasks (member_id, day, start_min, end_min, title)
  select m, t.day + 7, t.start_min, t.end_min, t.title from timetable.tasks t
   where t.member_id = m and t.day between p_from - 7 and p_from - 1
     and not exists (select 1 from timetable.tasks x where x.member_id = m and x.day = t.day + 7
       and x.start_min = t.start_min and x.end_min = t.end_min and x.title = t.title);
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- 管理人 ----------
create or replace function public.tt_admin_login(p_password text) returns json
language plpgsql security definer set search_path = '' as $$
declare h text;
begin
  if timetable.locked('admin') then return json_build_object('error', '輸錯太多次，請 5 分鐘後再試'); end if;
  select admin_hash into h from timetable.settings;
  if h is distinct from extensions.crypt(coalesce(p_password, ''), h) then
    perform timetable.note_attempt('admin', false);
    return json_build_object('error', '管理密碼不對');
  end if;
  perform timetable.note_attempt('admin', true);
  return json_build_object('token', timetable.new_session(null));
end $$;

create or replace function public.tt_admin_day(p_token text, p_day date) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  perform timetable.need_admin(p_token);
  return json_build_object(
    'invite', (select invite_code from timetable.settings),
    'members', coalesce((select json_agg(json_build_object('id', m.id, 'name', m.name, 'tasks',
        coalesce((select json_agg(json_build_object('start', t.start_min, 'end', t.end_min,
            'title', t.title, 'done', t.done) order by t.start_min, t.end_min, t.title)
          from timetable.tasks t where t.member_id = m.id and t.day = p_day), '[]'::json)) order by m.name)
      from timetable.members m), '[]'::json));
end $$;

create or replace function public.tt_admin_reset(p_token text, p_member uuid, p_password text) returns json
language plpgsql security definer set search_path = '' as $$
begin
  perform timetable.need_admin(p_token);
  if char_length(coalesce(p_password, '')) < 6 or octet_length(p_password) > 72 then
    return json_build_object('error', '密碼至少 6 個字，最多 72 個英數字');
  end if;
  update timetable.members set pass_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 8)) where id = p_member;
  delete from timetable.sessions where member_id = p_member;
  delete from timetable.attempts where who = p_member::text;
  return json_build_object('ok', true);
end $$;

create or replace function public.tt_admin_remove(p_token text, p_member uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform timetable.need_admin(p_token);
  delete from timetable.members where id = p_member;
end $$;

-- ---------- 權限 ----------
revoke all on all tables in schema timetable from public, anon, authenticated;
revoke all on all functions in schema timetable from public, anon, authenticated;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'tt\_%' loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon', f);
  end loop;
end $$;
notify pgrst, 'reload schema';

-- ---------- 產生管理密碼（邀請碼只在第一次產生） ----------
delete from timetable.sessions where member_id is null;
delete from timetable.attempts where who = 'admin';
with pw as materialized (select encode(extensions.gen_random_bytes(6), 'hex') as p),
saved as (
  insert into timetable.settings (admin_hash, invite_code)
  select extensions.crypt(p, extensions.gen_salt('bf', 8)), encode(extensions.gen_random_bytes(8), 'hex') from pw
  on conflict (id) do update set admin_hash = excluded.admin_hash
  returning 1)
select p as "管理密碼（請存好）" from pw, saved;
