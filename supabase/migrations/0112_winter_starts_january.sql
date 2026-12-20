-- ============================================================================
-- 0112 — Winter 2026 starts Monday, January 4, 2027 instead of Monday,
-- December 14, 2026. The whole Winter calendar slides three weeks.
--
-- Founder decision, December 14, 2026. Three weeks is 21 days, a whole
-- number of weeks, so every weekday stays the weekday it was: Monday
-- workshops stay Mondays, Thursday office hours stay Thursdays, Friday
-- Demo Day stays a Friday. The cohort keeps its nine weeks:
--
--   program        Dec 14, 2026 – Feb 12, 2027  →  Jan 4 – Mar 5, 2027
--   applications   close Dec 12, 6:59 p.m. ET   →  Jan 2, 6:59 p.m. ET
--   late entry     (if set)                     →  21 days later
--   workshops      Mondays 8–9 p.m. ET          →  Jan 4 … Mar 1
--   office hours   Thursdays 8–8:30 p.m. ET     →  Jan 7 … Mar 4
--   Demo Day       Fri Feb 12, 8–9 p.m. ET      →  Fri Mar 5, 8–9 p.m. ET
--
-- The one exception to "same weekday": the holiday office hours. The
-- published schedule moved December 24 and 31 to Wednesday, December 23
-- and 30. Three weeks later is mid-January, where there is no holiday, so
-- those two sessions go back to their Thursday slot (January 14 and 21) and
-- the "Holiday office hours move …" sentence is removed from Winter text.
--
-- The whole window stays in Eastern Standard Time (daylight time begins
-- March 14, 2027, after Demo Day and after the March 13 retro due date), so
-- 8 p.m. stays 8 p.m. The arithmetic is done on New York wall-clock time
-- regardless (pg_temp.b0_later), so it doesn't depend on the session's zone.
--
-- What moves, Winter rows only:
--   * cohorts: starts_on, ends_on, applications_close_at, late_entry_until;
--     a Winter cohort already flipped to 'active' goes back to 'upcoming'
--     (Active before the start date gives students the full app and shows
--     the kickoff as past — lib/cohort-readiness.ts).
--   * events that have not started yet: starts_at and ends_at. Events
--     already held (starts_at before this runs) keep their date, their
--     text and their recording.
--   * course_assignments (and the legacy assignments table, if present):
--     opens_at and due_at. Unlike the admin form's recompute, rows with
--     work handed in move too: every move here is three weeks LATER, so no
--     submission can become late because of it.
--   * Dates written in text — event titles and descriptions, the kickoff
--     page, module, lesson, resource and assignment text, the catch-up
--     plan — in the forms the Winter content uses: "Monday, December 14",
--     "Dec 14", "Dec. 14", "December 14, 2026", "Feb 8 – 12",
--     "December 23 and 30", "February 12th", "2026-12-14". Only dates from
--     December 1, 2026 to February 28, 2027 move; anything else (a Fall
--     date, a publisher-link check date) is left as it was.
--
-- What does NOT change here (docs/winter-move-2027-01.md has the list):
--   * Workbook PDFs and Markdown files already in Storage. They carry their
--     dates in the file. Regenerate them (scripts/cohort-readiness-winter.mjs
--     now produces January 4–March 5 dates).
--   * Announcements, emails and texts already sent, or already queued in
--     email_outbox / sms_outbox. Tell enrolled families yourself.
--   * The cohort's name ("Winter 2026") and its Stripe product.
--
-- Runs in one transaction: npm run db:migrate and Supabase's GitHub
-- integration wrap each file, and the SQL editor runs a pasted file as one.
--
-- Safe to re-run: the cohort's own dates are the marker. If Winter already
-- runs January 4 – March 5 this does nothing. If Winter has some third pair
-- of dates, it refuses rather than guessing. A database with no Winter row
-- (a fresh replay) is left alone.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Text date shifting.
-- ---------------------------------------------------------------------------

-- ts moved by `days` New York calendar days, keeping its wall-clock time.
create or replace function pg_temp.b0_later(ts timestamptz, days int) returns timestamptz
language sql immutable as $$
  select ((ts at time zone 'America/New_York') + make_interval(days => days)) at time zone 'America/New_York'
$$;

-- Is this calendar day one the move applies to?
create or replace function pg_temp.b0_in_window(d date) returns boolean
language sql immutable as $$
  select d between date '2026-12-01' and date '2027-02-28'
$$;

-- "January" / "Jan" / "Jan." for d, in the style the source used.
create or replace function pg_temp.b0_month(d date, source text, dot text) returns text
language sql immutable as $$
  select case when length(source) > 3 then to_char(d, 'FMMonth')
              else to_char(d, 'Mon') || coalesce(dot, '') end
$$;

-- "Monday" / "Mon" for d, in the style the source used.
create or replace function pg_temp.b0_weekday(d date, source text) returns text
language sql immutable as $$
  select case when lower(source) like '%day' then to_char(d, 'FMDay')
              else to_char(d, 'Dy') end
$$;

create or replace function pg_temp.b0_ordinal(n int) returns text
language sql immutable as $$
  select case when n % 100 between 11 and 13 then 'th'
              when n % 10 = 1 then 'st'
              when n % 10 = 2 then 'nd'
              when n % 10 = 3 then 'rd'
              else 'th' end
$$;

-- One written date (optionally a weekday before it, a same-month range end
-- after it, and a year), shifted by `days` if it falls in the window.
-- Captures, in order:
--   1 weekday  2 its dot  3 separator after it
--   4 month    5 its dot  6 space
--   7 day      8 ordinal suffix
--   9 range separator     10 range end day
--   11 year separator     12 year
create or replace function pg_temp.b0_shift_written(c text[], whole text, days int) returns text
language plpgsql immutable as $$
declare
  m int;
  y int;
  d date;
  e date;
  nd date;
  ne date;
  out text;
begin
  m := extract(month from to_date(left(c[4], 3), 'Mon'));
  y := coalesce(c[12]::int, case when m >= 11 then 2026 else 2027 end);
  begin
    d := make_date(y, m, c[7]::int);
  exception when others then
    return whole;  -- "Feb 30": not a date, leave it alone
  end;
  if not pg_temp.b0_in_window(d) then
    return whole;
  end if;
  if c[10] is not null then
    if c[10]::int <= c[7]::int then
      return whole;  -- "Dec 14 – 3": not a range we understand
    end if;
    begin
      e := make_date(y, m, c[10]::int);
    exception when others then
      return whole;
    end;
  end if;

  nd := d + days;
  out := '';
  if c[1] is not null then
    out := pg_temp.b0_weekday(nd, c[1]) || coalesce(c[2], '') || c[3];
  end if;
  out := out || pg_temp.b0_month(nd, c[4], c[5]) || c[6] || extract(day from nd)::int;
  if c[8] is not null then
    out := out || pg_temp.b0_ordinal(extract(day from nd)::int);
  end if;
  if e is not null then
    ne := e + days;
    out := out || c[9];
    if extract(month from ne) <> extract(month from nd) then
      out := out || pg_temp.b0_month(ne, c[4], c[5]) || c[6];
    end if;
    out := out || extract(day from ne)::int;
  end if;
  if c[12] is not null then
    out := out || c[11] || extract(year from coalesce(ne, nd))::int;
  end if;
  return out;
end
$$;

-- Every date in t moved by `days`. Scans left to right, so text it has
-- already written is never shifted twice.
create or replace function pg_temp.b0_shift_text(t text, days int) returns text
language plpgsql immutable as $$
declare
  written constant text :=
    '\m(?:(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Tues|Thurs|Mon|Tue|Wed|Thu|Fri|Sat|Sun)(\.?)(,?\s))?'
    || '(January|February|March|November|December|Jan|Feb|Mar|Nov|Dec)(\.?)(\s)'
    || '([0-9]{1,2})(st|nd|rd|th)?(?![0-9A-Za-z])'
    || '(?:(\s?[–—-]\s?|\sand\s|\s&\s)([0-9]{1,2})(?![0-9:])(?!\s?[ap]\.?\s?m))?'
    || '(?:(,?\s)(20[0-9]{2})(?![0-9]))?';
  iso constant text := '(?<![0-9-])(20[0-9]{2})-([0-9]{2})-([0-9]{2})(?![0-9])';
  pos int;
  s int;
  hit text;
  c text[];
  d date;
  out text;
  src text;
begin
  if t is null or t = '' then
    return t;
  end if;

  -- ISO dates first.
  src := t;
  out := '';
  pos := 1;
  loop
    s := regexp_instr(src, iso, pos);
    exit when s = 0;
    hit := regexp_substr(src, iso, pos);
    c := regexp_match(hit, '^' || iso);
    out := out || substr(src, pos, s - pos);
    begin
      d := make_date(c[1]::int, c[2]::int, c[3]::int);
    exception when others then
      d := null;
    end;
    if d is not null and pg_temp.b0_in_window(d) then
      out := out || to_char(d + days, 'YYYY-MM-DD');
    else
      out := out || hit;
    end if;
    pos := s + length(hit);
  end loop;
  out := out || substr(src, pos);

  -- Then dates written in words.
  src := out;
  out := '';
  pos := 1;
  loop
    s := regexp_instr(src, written, pos);
    exit when s = 0;
    hit := regexp_substr(src, written, pos);
    c := regexp_match(hit, '^' || written);
    out := out || substr(src, pos, s - pos) || pg_temp.b0_shift_written(c, hit, days);
    pos := s + length(hit);
  end loop;
  return out || substr(src, pos);
end
$$;

-- Winter text minus the sentence that announced the December holiday moves.
create or replace function pg_temp.b0_winter_text(t text, days int) returns text
language sql immutable as $$
  select pg_temp.b0_shift_text(
    regexp_replace(t, '\s*\mHoliday office hours (move|moved|are moved)\M[^.!?]*[.!?]', '', 'gi'),
    days)
$$;

create or replace function pg_temp.b0_winter_json(j jsonb, days int) returns jsonb
language sql immutable as $$
  select case when j is null then null else pg_temp.b0_winter_text(j::text, days)::jsonb end
$$;

-- ---------------------------------------------------------------------------
-- The move.
-- ---------------------------------------------------------------------------

do $$
declare
  winter constant uuid := 'e3db019a-e723-4614-a5a1-1c2868883f42';
  shift constant int := 21;
  -- Tests pin "now"; production uses the real clock.
  v_now timestamptz := coalesce(nullif(current_setting('batch0.migration_now', true), '')::timestamptz, now());
  c record;
  n int;
  leftovers text;
begin
  select * into c from public.cohorts where id = winter for update;
  if not found then
    raise notice '0112: no Winter cohort here; nothing to move';
    return;
  end if;
  if c.starts_on = date '2027-01-04' and c.ends_on = date '2027-03-05' then
    raise notice '0112: Winter already runs January 4 – March 5, 2027; nothing to do';
    return;
  end if;
  if c.starts_on is distinct from date '2026-12-14' or c.ends_on is distinct from date '2027-02-12' then
    raise exception '0112: Winter runs % – %, not the December 14 – February 12 calendar this moves; review before applying',
      c.starts_on, c.ends_on;
  end if;
  if c.status in ('completed', 'cancelled') then
    raise exception '0112: Winter is %; refusing to move it', c.status;
  end if;

  -- The cohort.
  update public.cohorts set
    starts_on = date '2027-01-04',
    ends_on = date '2027-03-05',
    applications_close_at = pg_temp.b0_later(applications_close_at, shift),
    late_entry_until = pg_temp.b0_later(late_entry_until, shift),
    catch_up_plan = pg_temp.b0_winter_text(catch_up_plan, shift),
    status = case when status = 'active' then 'upcoming' else status end
  where id = winter;

  -- Events not yet held. The two holiday office hours (Wednesday Dec 23 and
  -- Dec 30) go back to Thursday: one day more.
  create temp table b0_moving on commit drop as
    select e.id,
           case when e.type = 'office_hours'
                 and (e.starts_at at time zone 'America/New_York')::date in (date '2026-12-23', date '2026-12-30')
                then shift + 1 else shift end as days
    from public.events e
    where e.cohort_id = winter
      and e.starts_at >= v_now
      and pg_temp.b0_in_window((e.starts_at at time zone 'America/New_York')::date);

  update public.events e set
    starts_at = pg_temp.b0_later(e.starts_at, m.days),
    ends_at = pg_temp.b0_later(e.ends_at, m.days),
    title = pg_temp.b0_winter_text(
      case when m.days > shift then regexp_replace(e.title, '\mHoliday office hours\M', 'Office hours', 'gi') else e.title end,
      m.days),
    -- A holiday session's own note about the move ("Wed, Dec 23 instead of
    -- Thu, Dec 24 for the holiday") no longer applies: drop that sentence.
    description = nullif(btrim(pg_temp.b0_winter_text(
      case when m.days > shift
           then regexp_replace(e.description, '[^.!?]*\m(instead of|holiday|christmas|new year)[^.!?]*[.!?]\s*', '', 'gi')
           else e.description end,
      m.days)), ''),
    updated_at = now()
  from b0_moving m
  where e.id = m.id;
  get diagnostics n = row_count;
  raise notice '0112: moved % Winter events', n;

  -- The kickoff page.
  update public.cohort_kickoff set
    headline = pg_temp.b0_winter_text(headline, shift),
    intro = pg_temp.b0_winter_text(intro, shift),
    time_label = pg_temp.b0_winter_text(time_label, shift),
    note = pg_temp.b0_winter_text(note, shift),
    agenda = pg_temp.b0_winter_json(agenda, shift),
    checklist = pg_temp.b0_winter_json(checklist, shift),
    updated_at = now()
  where cohort_id = winter;

  -- Course content.
  update public.modules set
    title = pg_temp.b0_winter_text(title, shift),
    summary = pg_temp.b0_winter_text(summary, shift)
  where cohort_id = winter
    and (title, summary) is distinct from
        (pg_temp.b0_winter_text(title, shift), pg_temp.b0_winter_text(summary, shift));
  get diagnostics n = row_count;
  raise notice '0112: re-dated text in % Winter modules', n;

  update public.lessons l set
    title = pg_temp.b0_winter_text(l.title, shift),
    description = pg_temp.b0_winter_text(l.description, shift),
    materials = pg_temp.b0_winter_json(l.materials, shift)
  from public.modules mo
  where mo.id = l.module_id and mo.cohort_id = winter
    and (l.title, l.description, l.materials) is distinct from
        (pg_temp.b0_winter_text(l.title, shift), pg_temp.b0_winter_text(l.description, shift),
         pg_temp.b0_winter_json(l.materials, shift));
  get diagnostics n = row_count;
  raise notice '0112: re-dated text in % Winter lessons', n;

  update public.resources set
    title = pg_temp.b0_winter_text(title, shift),
    description = pg_temp.b0_winter_text(description, shift),
    updated_at = now()
  where cohort_id = winter
    and (title, description) is distinct from
        (pg_temp.b0_winter_text(title, shift), pg_temp.b0_winter_text(description, shift));
  get diagnostics n = row_count;
  raise notice '0112: re-dated text in % Winter resources', n;

  -- Assignments: every dated one in the Winter window, text too.
  update public.course_assignments set
    opens_at = pg_temp.b0_later(opens_at, shift),
    due_at = pg_temp.b0_later(due_at, shift),
    title = pg_temp.b0_winter_text(title, shift),
    instructions = pg_temp.b0_winter_text(instructions, shift),
    updated_at = now()
  where cohort_id = winter
    and (pg_temp.b0_in_window((opens_at at time zone 'America/New_York')::date)
         or pg_temp.b0_in_window((due_at at time zone 'America/New_York')::date));
  get diagnostics n = row_count;
  raise notice '0112: moved % Winter assignments', n;

  if to_regclass('public.assignments') is not null then
    execute $q$
      update public.assignments set due_at = pg_temp.b0_later(due_at, $2)
      where cohort_id = $1
        and pg_temp.b0_in_window((due_at at time zone 'America/New_York')::date)
    $q$ using winter, shift;
  end if;

  -- Read back.
  if exists (select 1 from public.events
             where cohort_id = winter and starts_at >= v_now
               and (starts_at at time zone 'America/New_York')::date > date '2027-03-05') then
    raise exception '0112: a Winter event would land after Demo Day (March 5); review before applying';
  end if;
  if exists (select 1 from public.events
             where cohort_id = winter and starts_at >= v_now and type = 'office_hours'
               and extract(isodow from (starts_at at time zone 'America/New_York')) = 3) then
    raise exception '0112: a Winter office hour still falls on a Wednesday; review before applying';
  end if;

  -- Anything that still reads like the old December calendar is reported,
  -- not guessed at. docs/winter-move-2027-01.md has the same query.
  select string_agg(distinct src, ', ') into leftovers from (
    select 'events' as src, coalesce(title, '') || ' ' || coalesce(description, '') as t
      from public.events where cohort_id = winter and starts_at >= v_now
    union all select 'cohort_kickoff', concat_ws(' ', headline, intro, time_label, note, agenda::text, checklist::text)
      from public.cohort_kickoff where cohort_id = winter
    union all select 'modules', concat_ws(' ', title, summary) from public.modules where cohort_id = winter
    union all select 'lessons', concat_ws(' ', l.title, l.description, l.materials::text)
      from public.lessons l join public.modules mo on mo.id = l.module_id where mo.cohort_id = winter
    union all select 'resources', concat_ws(' ', title, description) from public.resources where cohort_id = winter
    union all select 'course_assignments', concat_ws(' ', title, instructions) from public.course_assignments where cohort_id = winter
  ) x
  where t ~* '\m(Dec(ember)?\.?\s+([1-9]|1[0-9]|2[01])(?![0-9])|12/(1[2-9]|2[01])\M|2026-12-(0[1-9]|1[0-9]|2[01])|holiday|christmas|new year)';
  if leftovers is not null then
    raise notice '0112: some Winter text still mentions early December or the holidays (%); check it in the admin', leftovers;
  end if;
end
$$;
