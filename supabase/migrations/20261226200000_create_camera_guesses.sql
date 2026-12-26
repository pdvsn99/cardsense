-- What the camera thought happened in a round, and what the players said about it.
create table public.camera_guesses (
  round_id uuid not null references public.rounds (id) on delete cascade,
  n smallint not null,
  v integer not null,
  seat smallint,
  type text not null check (type in ('start', 'top', 'play', 'draw', 'take', 'pick', 'hand')),
  guessed text[] not null,
  answer text not null check (answer in ('yes', 'no', 'undone', 'missed')),
  actual text[],
  likeness real,
  margin real,
  primary key (round_id, n)
);
comment on table public.camera_guesses is 'One row per thing the camera noticed, in order of n. answer: yes = the player agreed, no = they said it was wrong, undone = they agreed then took it back, missed = the camera never noticed. actual is what it really was, or null if nobody said. likeness is how well the symbol matched (0 to 1) and margin how far ahead it was of the next best, for the least sure card.';

alter table public.camera_guesses enable row level security;
revoke all on public.camera_guesses from anon, authenticated;

-- Needs the same secret as save_round. A second save of a round replaces the first.
create function public.save_guesses(secret text, round uuid, data jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from private.app_secret s
                 where s.name = 'save_round' and s.sha256 = extensions.digest(secret, 'sha256')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  delete from public.camera_guesses g where g.round_id = round;
  insert into public.camera_guesses (round_id, n, v, seat, type, guessed, answer, actual, likeness, margin)
  select round, i::smallint, (g->>'v')::int, (g->>'seat')::smallint, g->>'type',
         array(select jsonb_array_elements_text(g->'guessed')), g->>'answer',
         case when jsonb_typeof(g->'actual') = 'array' then array(select jsonb_array_elements_text(g->'actual')) end,
         (g->>'likeness')::real, (g->>'margin')::real
  from jsonb_array_elements(data) with ordinality as x(g, i);
end $$;
revoke all on function public.save_guesses(text, uuid, jsonb) from public, authenticated;
grant execute on function public.save_guesses(text, uuid, jsonb) to anon;
