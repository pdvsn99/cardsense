-- Already applied to the cardsense project in Supabase. Kept here as the record.
create table public.rounds (
  id uuid primary key,
  code text not null,
  started_at timestamptz not null,
  finished_at timestamptz not null,
  players text[] not null,
  winner_seat smallint,
  first_seat smallint not null,
  start_top text not null,
  start_color text not null
);
comment on table public.rounds is 'One row per finished CardSense round. winner_seat is null if the round was ended early. Seats count from 0, matching the players list.';

create table public.turns (
  round_id uuid not null references public.rounds (id) on delete cascade,
  v integer not null,
  seat smallint not null,
  type text not null,
  card text,
  color text,
  top text not null,
  top_color text not null,
  dir smallint not null,
  counts smallint[] not null,
  hand text[],
  advice_card text,
  advice_color text,
  advice_chance real,
  primary key (round_id, v)
);
comment on table public.turns is 'What each player faced and did, in order of v. top, counts and hand are from before the move. hand and advice are null if that phone never sent them.';

alter table public.rounds enable row level security;
alter table public.turns enable row level security;
revoke all on public.rounds, public.turns from anon, authenticated;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
-- Holds the SHA-256 of ROUND_SECRET, added by hand and never committed.
create table private.app_secret (name text primary key, sha256 bytea not null);

-- The only way in from outside. Needs the secret that the Netlify server holds.
create function public.save_round(secret text, data jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare rid uuid := (data->>'id')::uuid;
begin
  if not exists (select 1 from private.app_secret s
                 where s.name = 'save_round' and s.sha256 = extensions.digest(secret, 'sha256')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  insert into public.rounds (id, code, started_at, finished_at, players, winner_seat, first_seat, start_top, start_color)
  values (rid, data->>'code', (data->>'started_at')::timestamptz, (data->>'finished_at')::timestamptz,
          array(select jsonb_array_elements_text(data->'players')), (data->>'winner_seat')::smallint,
          (data->>'first_seat')::smallint, data->>'start_top', data->>'start_color')
  on conflict (id) do update set finished_at = excluded.finished_at, winner_seat = excluded.winner_seat;

  -- Moves taken back with Undo after an earlier save.
  delete from public.turns t where t.round_id = rid
    and t.v not in (select (m->>'v')::int from jsonb_array_elements(data->'turns') m);

  insert into public.turns (round_id, v, seat, type, card, color, top, top_color, dir, counts, hand, advice_card, advice_color, advice_chance)
  select rid, (m->>'v')::int, (m->>'seat')::smallint, m->>'type', m->>'card', m->>'color', m->>'top', m->>'top_color', (m->>'dir')::smallint,
         array(select x::smallint from jsonb_array_elements_text(m->'counts') x),
         case when jsonb_typeof(m->'hand') = 'array' then array(select jsonb_array_elements_text(m->'hand')) end,
         m->>'advice_card', m->>'advice_color', (m->>'advice_chance')::real
  from jsonb_array_elements(data->'turns') m
  -- Each phone only knows its own hands, so never wipe what another phone sent.
  on conflict (round_id, v) do update set
    hand = coalesce(excluded.hand, turns.hand),
    advice_card = coalesce(excluded.advice_card, turns.advice_card),
    advice_color = coalesce(excluded.advice_color, turns.advice_color),
    advice_chance = coalesce(excluded.advice_chance, turns.advice_chance);
end $$;
revoke all on function public.save_round(text, jsonb) from public, authenticated;
grant execute on function public.save_round(text, jsonb) to anon;
