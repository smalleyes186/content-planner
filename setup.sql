-- E-Rise 工作表：資料庫設定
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
  title text not null check (char_length(title) between 1 and 60),
  done boolean not null default false,
  created_at timestamptz not null default clock_timestamp()
);
alter table timetable.tasks add column if not exists link text
  check (link ~ '^https?://[^[:space:]]+$' and char_length(link) <= 500);
alter table timetable.settings add column if not exists goals jsonb not null default '{"貼文": 5, "短影片": 3}';
-- 從舊版（有時段的週課表）升級
alter table timetable.tasks add column if not exists created_at timestamptz not null default clock_timestamp();
alter table timetable.tasks drop column if exists start_min, drop column if exists end_min;
drop function if exists public.tt_week(text, date, uuid);
drop function if exists public.tt_add(text, date[], int, int, text);
drop function if exists public.tt_edit(text, uuid, date, int, int, text);
drop function if exists public.tt_copy_week(text, date);
drop function if exists public.tt_month(text, date, uuid);
drop function if exists public.tt_admin_day(text, date);

create index if not exists tasks_member_day on timetable.tasks (member_id, day);
create index if not exists tasks_day on timetable.tasks (day);
-- 破關紀錄：某人在某週（週一日期）達成當時的每週目標。之後調整目標，舊紀錄不受影響
create table if not exists timetable.clears (
  member_id uuid not null references timetable.members on delete cascade,
  week date not null,
  primary key (member_id, week)
);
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
  insert into timetable.sessions values (timetable.hash_token(t), p_member, now() + interval '1 year');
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

create or replace function timetable.settle(p_member uuid, p_week date) returns void
language plpgsql set search_path = '' as $$
declare ok boolean;
begin
  select coalesce(bool_and((select count(*) from timetable.tasks t where t.member_id = p_member and t.done
      and t.title = g.key and t.day >= p_week and t.day < p_week + 7) >= g.value::int), false) into ok
    from timetable.settings s, jsonb_each_text(s.goals) g where g.value::int > 0;
  if ok then
    insert into timetable.clears select id, p_week from timetable.members where id = p_member on conflict do nothing;
  else
    delete from timetable.clears where member_id = p_member and week = p_week;
  end if;
end $$;

create or replace function timetable.on_task() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op <> 'INSERT' and old.done then
    perform timetable.settle(old.member_id, date_trunc('week', old.day)::date);
  end if;
  if tg_op <> 'DELETE' and new.done then
    perform timetable.settle(new.member_id, date_trunc('week', new.day)::date);
  end if;
  return null;
end $$;
drop trigger if exists settle on timetable.tasks;
create trigger settle after insert or delete or update of done, day, title on timetable.tasks
  for each row execute function timetable.on_task();

-- 經驗值：越花時間的內容分數越高
create or replace function timetable.xp(p_title text) returns int
language sql immutable set search_path = '' as $$
  select case p_title when '貼文' then 10 when '短影片' then 20 when '直播' then 30 when '長影片' then 40 else 5 end $$;

-- ---------- 夥伴 ----------
-- 名字已存在但密碼正確時，直接當成登入，不必重新設定
create or replace function public.tt_register(p_code text, p_name text, p_password text) returns json
language plpgsql security definer set search_path = '' as $$
declare n text := timetable.tidy(p_name); m uuid; r json;
begin
  if not exists (select 1 from timetable.settings where invite_code = p_code) then
    return json_build_object('error', '邀請連結無效，請向管理人索取新的連結');
  end if;
  if char_length(n) not between 1 and 20 then
    return json_build_object('error', '帳號請填 1 到 20 個字');
  end if;
  if char_length(coalesce(p_password, '')) < 6 or octet_length(p_password) > 72 then
    return json_build_object('error', '密碼至少 6 個字，最多 72 個英數字');
  end if;
  insert into timetable.members (name, pass_hash)
  values (n, extensions.crypt(p_password, extensions.gen_salt('bf', 8)))
  on conflict do nothing returning id into m;
  if m is null then
    r := public.tt_login(n, p_password);
    if r ->> 'token' is not null then return r; end if;
    return json_build_object('error', '這個帳號已經有人用了。是你的話請檢查密碼，不是的話請換一個名字');
  end if;
  return json_build_object('token', timetable.new_session(m), 'name', n);
end $$;

create or replace function public.tt_login(p_name text, p_password text) returns json
language plpgsql security definer set search_path = '' as $$
declare m timetable.members; k text;
begin
  select * into m from timetable.members where lower(name) = lower(timetable.tidy(p_name));
  if not found then return json_build_object('error', '帳號或密碼不對'); end if;
  k := m.id::text;
  if timetable.locked(k) then return json_build_object('error', '輸錯太多次，請 5 分鐘後再試'); end if;
  if m.pass_hash is distinct from extensions.crypt(coalesce(p_password, ''), m.pass_hash) then
    perform timetable.note_attempt(k, false);
    return json_build_object('error', '帳號或密碼不對');
  end if;
  perform timetable.note_attempt(k, true);
  return json_build_object('token', timetable.new_session(m.id), 'name', m.name);
end $$;

create or replace function public.tt_logout(p_token text) returns void
language sql security definer set search_path = '' as
$$ delete from timetable.sessions where token_hash = timetable.hash_token(p_token) $$;

-- 全員共用的課表：登入的人都看得到所有人的事項；只有管理人拿得到邀請碼
create or replace function public.tt_board(p_token text, p_month date) returns json
language plpgsql stable security definer set search_path = '' as $$
declare
  s timetable.sessions := timetable.session(p_token);
  d1 date := date_trunc('month', p_month)::date;
begin
  return json_build_object(
    'me', s.member_id,
    'goals', (select goals from timetable.settings),
    'invite', case when s.member_id is null then (select invite_code from timetable.settings) end,
    'members', coalesce((select json_agg(json_build_object('id', id, 'name', name) order by created_at, name)
      from timetable.members), '[]'::json),
    'tasks', coalesce((select json_agg(json_build_object('id', id, 'member', member_id, 'day', day,
        'title', title, 'done', done, 'link', link) order by day, created_at, title)
      from timetable.tasks where day >= d1 and day < d1 + interval '1 month'), '[]'::json));
end $$;

-- 同一天已經有相同事項就不重複加
create or replace function public.tt_add(p_token text, p_days date[], p_title text) returns int
language plpgsql security definer set search_path = '' as $$
declare m uuid := timetable.need_member(p_token); t text := timetable.tidy(p_title); n int;
begin
  if cardinality(p_days) > 31 or exists (select 1 from timetable.tasks
      where member_id = m and day = any (p_days) group by day having count(*) >= 30) then
    raise exception 'LIMIT';
  end if;
  insert into timetable.tasks (member_id, day, title)
  select m, d, t from (select distinct unnest(p_days) d) x
   where not exists (select 1 from timetable.tasks k where k.member_id = m and k.day = d and k.title = t);
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.tt_edit(p_token text, p_id uuid, p_day date, p_title text) returns void
language plpgsql security definer set search_path = '' as $$
declare m uuid := timetable.need_member(p_token);
begin
  update timetable.tasks set day = p_day, title = timetable.tidy(p_title) where id = p_id and member_id = m;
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

-- 成品連結：只接受 http(s)，空白代表移除
create or replace function public.tt_link(p_token text, p_id uuid, p_link text) returns json
language plpgsql security definer set search_path = '' as $$
declare m uuid := timetable.need_member(p_token); l text := nullif(btrim(coalesce(p_link, '')), '');
begin
  if l !~ '^https?://[^[:space:]]+$' or char_length(l) > 500 then
    return json_build_object('error', '連結要用 http:// 或 https:// 開頭');
  end if;
  update timetable.tasks set link = l where id = p_id and member_id = m;
  return json_build_object('ok', true);
end $$;

-- 這件事之後的同名事項：'week' 只算同一個星期幾，'all' 全部；已完成的保留不動
create or replace function timetable.later(p_member uuid, p_id uuid, p_scope text) returns setof uuid
language sql stable set search_path = '' as $$
  select k.id from timetable.tasks t join timetable.tasks k on k.member_id = t.member_id
   where t.id = p_id and t.member_id = p_member and (k.id = t.id or (
     k.title = t.title and k.day > t.day and not k.done and (p_scope = 'all'
       or (p_scope = 'week' and extract(isodow from k.day) = extract(isodow from t.day))))) $$;

create or replace function public.tt_rename_later(p_token text, p_id uuid, p_scope text, p_title text) returns int
language plpgsql security definer set search_path = '' as $$
declare m uuid := timetable.need_member(p_token); n int;
begin
  update timetable.tasks set title = timetable.tidy(p_title)
   where id in (select timetable.later(m, p_id, p_scope));
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.tt_delete_later(p_token text, p_id uuid, p_scope text) returns int
language plpgsql security definer set search_path = '' as $$
declare m uuid := timetable.need_member(p_token); n int;
begin
  delete from timetable.tasks where id in (select timetable.later(m, p_id, p_scope));
  get diagnostics n = row_count;
  return n;
end $$;

-- 照星期幾複製上個月：第 2 個週三對第 2 個週三；這個月多出來的第 5 週，沿用上個月最後一週
-- 只複製到 p_today 以後的日子，已經有的不重複加
create or replace function public.tt_copy_month(p_token text, p_month date, p_today date) returns int
language plpgsql security definer set search_path = '' as $$
declare
  m uuid := timetable.need_member(p_token);
  d1 date := date_trunc('month', p_month)::date;
  p1 date := (date_trunc('month', p_month) - interval '1 month')::date;
  n int;
begin
  insert into timetable.tasks (member_id, day, title)
  select distinct on (dst.d, t.title) m, dst.d, t.title
    from (select d1 + i as d, i / 7 as nth, extract(isodow from d1 + i) as dow
            from generate_series(0, 30) i where d1 + i < d1 + interval '1 month') dst
    join (select p1 + i as d, i / 7 as nth, extract(isodow from p1 + i) as dow,
                 max(i / 7) over (partition by extract(isodow from p1 + i)) as last_nth
            from generate_series(0, 30) i where p1 + i < d1) src
      on src.dow = dst.dow and src.nth = least(dst.nth, src.last_nth)
    join timetable.tasks t on t.member_id = m and t.day = src.d
   where dst.d >= p_today
     and not exists (select 1 from timetable.tasks k where k.member_id = m and k.day = dst.d and k.title = t.title)
   order by dst.d, t.title, t.created_at;
  get diagnostics n = row_count;
  return n;
end $$;

-- 每個人的提醒（上週、這週到昨天沒完成幾項，這週和下週排了幾項）與完成率
-- 完成率只算到今天為止該做的，提前完成的也算進去
create or replace function public.tt_status(p_token text, p_today date) returns json
language plpgsql stable security definer set search_path = '' as $$
declare w date := date_trunc('week', p_today)::date; mo date := date_trunc('month', p_today)::date;
begin
  perform timetable.session(p_token);
  return coalesce((select json_agg(to_jsonb(x) || to_jsonb(g) order by x.name) from (
    select m.id, m.name,
      count(t.id) filter (where t.day >= w - 7 and t.day < w and not t.done) as last_undone,
      min(t.day) filter (where t.day >= w - 7 and t.day < w and not t.done) as last_day,
      count(t.id) filter (where t.day >= w and t.day < p_today and not t.done) as week_undone,
      min(t.day) filter (where t.day >= w and t.day < p_today and not t.done) as week_day,
      count(t.id) filter (where t.day >= w and t.day < w + 7) as this_total,
      count(t.id) filter (where t.day >= w + 7 and t.day < w + 14) as next_total,
      count(t.id) filter (where t.day >= w and t.day < w + 7 and t.done) as week_done,
      count(t.id) filter (where t.day >= w and t.day < w + 7 and (t.done or t.day <= p_today)) as week_due,
      count(t.id) filter (where t.day >= mo and t.day < mo + interval '1 month' and t.done) as month_done,
      count(t.id) filter (where t.day >= mo and t.day < mo + interval '1 month' and (t.done or t.day <= p_today)) as month_due,
      (select coalesce(jsonb_object_agg(title, n), '{}') from (select k.title, count(*) n from timetable.tasks k
        where k.member_id = m.id and k.done and k.day >= w and k.day < w + 7 group by k.title) y) as week_kinds
    from timetable.members m
    left join timetable.tasks t on t.member_id = m.id and t.day >= least(w - 7, mo) and t.day < greatest(w + 14, (mo + interval '1 month')::date)
    group by m.id, m.name) x
    cross join lateral (select
      coalesce(sum(timetable.xp(a.title)), 0) as xp,
      count(*) as total_done,
      count(a.link) as links,
      count(distinct a.title) filter (where a.title in ('貼文', '短影片', '直播', '長影片')) as kinds_done,
      (select coalesce(json_agg(c.week order by c.week desc), '[]') from timetable.clears c where c.member_id = x.id) as clears
      from timetable.tasks a where a.member_id = x.id and a.done and a.day <= p_today) g), '[]'::json);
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

create or replace function public.tt_admin_goals(p_token text, p_goals jsonb) returns json
language plpgsql security definer set search_path = '' as $$
begin
  perform timetable.need_admin(p_token);
  if jsonb_typeof(p_goals) is distinct from 'object' or (select count(*) from jsonb_object_keys(p_goals)) > 10
     or exists (select 1 from jsonb_each_text(p_goals) where char_length(key) > 20 or value !~ '^[0-9]{1,2}$') then
    return json_build_object('error', '目標請填 0 到 99 的數字');
  end if;
  update timetable.settings set goals = p_goals where id;
  -- 用新目標重算這一週，過去的破關紀錄保留
  perform timetable.settle(id, date_trunc('week', now() at time zone 'Asia/Taipei')::date) from timetable.members;
  return json_build_object('ok', true);
end $$;

-- 換新的邀請碼，舊連結立刻失效；已經加入的人不受影響
create or replace function public.tt_admin_password(p_token text, p_old text, p_new text) returns json
language plpgsql security definer set search_path = '' as $$
declare h text;
begin
  perform timetable.need_admin(p_token);
  if timetable.locked('admin') then return json_build_object('error', '輸錯太多次，請 5 分鐘後再試'); end if;
  if length(coalesce(p_new, '')) < 8 then return json_build_object('error', '新密碼至少 8 個字'); end if;
  if octet_length(p_new) > 72 then return json_build_object('error', '新密碼太長了'); end if;
  select admin_hash into h from timetable.settings;
  if h is distinct from extensions.crypt(coalesce(p_old, ''), h) then
    perform timetable.note_attempt('admin', false);
    return json_build_object('error', '目前的密碼不對');
  end if;
  perform timetable.note_attempt('admin', true);
  update timetable.settings set admin_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 10)) where id;
  -- 其他裝置上的管理登入一併失效
  delete from timetable.sessions where member_id is null and token_hash <> timetable.hash_token(p_token);
  return json_build_object('ok', true);
end $$;

create or replace function public.tt_admin_invite(p_token text) returns json
language plpgsql security definer set search_path = '' as $$
declare c text := encode(extensions.gen_random_bytes(8), 'hex');
begin
  perform timetable.need_admin(p_token);
  update timetable.settings set invite_code = c where id;
  return json_build_object('invite', c);
end $$;

create or replace function public.tt_admin_export(p_token text) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  perform timetable.need_admin(p_token);
  return coalesce((select json_agg(json_build_array(t.day, m.name, t.title, t.done, coalesce(t.link, ''))
      order by t.day, m.name, t.created_at)
    from timetable.tasks t join timetable.members m on m.id = t.member_id), '[]'::json);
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

-- 第一次升級時，補算已經完成的週
select timetable.settle(member_id, week) from (
  select distinct member_id, date_trunc('week', day)::date as week from timetable.tasks where done) x
 where not exists (select 1 from timetable.clears);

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
