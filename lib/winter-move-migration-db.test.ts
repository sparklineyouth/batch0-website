import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// 0112 slides the whole Winter 2026 calendar three weeks, from
// Dec 14 – Feb 12 to Jan 4 – Mar 5, 2027. The fixture below is shaped like
// production (docs/campaign-release-2026-09.md, "Winter welcome and confirmed
// timetable"): nine Monday workshops, nine office hours with the two holiday
// ones on Wednesday Dec 23 and 30, Demo Day Friday Feb 12, all 8 p.m. Eastern.

const migration = await readFile(
  new URL("../supabase/migrations/0112_winter_starts_january.sql", import.meta.url),
  "utf8",
);

const WINTER = "e3db019a-e723-4614-a5a1-1c2868883f42";
const FALL = "6350c6ac-70f0-4f53-93d5-c99e397185a9";
// The morning of the day the decision was made: tonight's Dec 14 workshop
// hasn't happened yet; the Dec 7 info session has.
const NOW = "2026-12-14T11:36:00Z";

/** 8 p.m. New York on a calendar day, as a UTC instant (EST all winter). */
const eightPm = (day: string) => `${day}T20:00:00-05:00`;

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const MONDAYS = Array.from({ length: 9 }, (_, i) => addDays("2026-12-14", 7 * i));
const OFFICE_HOURS = Array.from({ length: 9 }, (_, i) => addDays("2026-12-17", 7 * i)).map((d) =>
  d === "2026-12-24" ? "2026-12-23" : d === "2026-12-31" ? "2026-12-30" : d,
);

const KICKOFF_INTRO =
  "Winter runs December 14, 2026–February 12, 2027. Applications close Dec 12. " +
  "Holiday office hours move from December 24 and 31 to Wednesday, December 23 and 30, at the same time. " +
  "Demo Day is Friday, February 12th.";

async function setup(opts: { status?: string; startsOn?: string; endsOn?: string; noWinter?: boolean } = {}) {
  const db = new PGlite();
  await db.exec(`
    create table cohorts(id uuid primary key, name text, starts_on date, ends_on date, status text,
      applications_close_at timestamptz, late_entry_until timestamptz, catch_up_plan text);
    create table events(id text primary key, cohort_id uuid, type text, title text, description text,
      starts_at timestamptz not null, ends_at timestamptz, live_ended_at timestamptz,
      updated_at timestamptz not null default now());
    create table cohort_kickoff(cohort_id uuid primary key, headline text, intro text, time_label text,
      note text, agenda jsonb, checklist jsonb, updated_at timestamptz not null default now());
    create table modules(id text primary key, cohort_id uuid, week int, title text, summary text);
    create table lessons(id text primary key, module_id text, title text, description text, materials jsonb);
    create table resources(id text primary key, cohort_id uuid, title text, description text,
      updated_at timestamptz not null default now());
    create table course_assignments(id text primary key, cohort_id uuid, week int, release_mode text,
      title text, instructions text, opens_at timestamptz, due_at timestamptz,
      updated_at timestamptz not null default now(),
      check (due_at is null or opens_at is null or due_at > opens_at));
  `);
  await db.query(
    `insert into cohorts values
      ($1,'Fall 2026','2026-09-14','2026-11-13','completed','2026-09-30T23:59:59.999-04:00','2026-09-30T23:59:59.999-04:00','Fall plan'),
      ($2,'Winter 2026',$3,$4,$5,'2026-12-12T23:59:00Z',null,null)`,
    [FALL, opts.noWinter ? "00000000-0000-4000-8000-000000000000" : WINTER,
     opts.startsOn ?? "2026-12-14", opts.endsOn ?? "2027-02-12", opts.status ?? "upcoming"],
  );

  const events: [string, string, string, string, string, string][] = [];
  MONDAYS.forEach((d, i) =>
    events.push([`ws${i + 1}`, WINTER, "workshop", `Week ${i + 1} workshop`, `Monday, ${fmt(d)} · 8–9 p.m. Eastern`, d]),
  );
  OFFICE_HOURS.forEach((d, i) =>
    events.push([
      `oh${i + 1}`, WINTER, "office_hours",
      d === "2026-12-23" || d === "2026-12-30" ? "Holiday office hours" : "Office hours",
      d === "2026-12-23" ? "Wed, Dec 23 instead of Thu, Dec 24 for the holiday. Bring your questions." : "Thursday office hours.",
      d,
    ]),
  );
  events.push(["demo", WINTER, "demo_day", "Demo Day", "Friday, February 12, 2027 · 8–9 p.m. Eastern", "2027-02-12"]);
  events.push(["info", WINTER, "other", "Info session", "Held Monday, Dec 7.", "2026-12-07"]);
  events.push(["fall-ws", FALL, "workshop", "Fall workshop", "Dec 14 is not Fall's to move", "2026-12-14"]);
  for (const [id, cohort, type, title, description, day] of events) {
    const end = type === "office_hours" ? "30 minutes" : "1 hour";
    await db.query(
      `insert into events(id,cohort_id,type,title,description,starts_at,ends_at)
       values($1,$2,$3,$4,$5,$6::timestamptz,$6::timestamptz + interval '${end}')`,
      [id, cohort, type, title, description, eightPm(day)],
    );
  }

  await db.query(
    `insert into cohort_kickoff values($1,'Kickoff: Monday, December 14',$2,
      'Kickoff: Mon, Dec. 14 · 8–9 p.m. Eastern. Workshops: Mondays 8–9 p.m.; office hours: Thursdays 8–8:30 p.m. Eastern.',
      'Week 9 (Feb 8 – 12) is demo week. Week 3 runs Dec 28 – Jan 3.',
      $3::jsonb, $4::jsonb, now())`,
    [
      WINTER,
      KICKOFF_INTRO,
      JSON.stringify([{ title: "Kickoff", body: "Monday, December 14 at 8 p.m." }]),
      JSON.stringify([{ label: "Watch the intro before Dec 10", href: "/dashboard/course" }]),
    ],
  );
  await db.query(
    `insert into modules values
      ('m1',$1,1,'Week 1','2026-12-14–2026-12-20'),
      ('m9',$1,9,'Week 9','2027-02-08–2027-02-12'),
      ('fm1',$2,1,'Fall week 1','2026-09-14–2026-09-20')`,
    [WINTER, FALL],
  );
  await db.query(
    `insert into lessons values
      ('l1','m1','Welcome','December 14, 2026–February 12, 2027. By February 12, 2027, I want a project.',
        '[{"title":"Week 1 workbook (Dec 14 – 20)","path":"course-launch/winter-2026/week-01-workbook.pdf"}]'),
      ('fl1','fm1','Fall welcome','September 14–November 13, 2026.','[]')`,
  );
  await db.query(
    `insert into resources values
      ('r1',$1,'Template','Publisher link checked 2026-09-14. Use it by Jan 10.', now()),
      ('r2',$1,'Unchanged','No dates here.', now())`,
    [WINTER],
  );
  await db.query(
    `insert into course_assignments values
      ('intro',$1,null,'date','Intro video','Due Thu, Dec 10, before the cohort starts Dec 14.',
        null,'2026-12-10T23:59:00-05:00', now()),
      ('w1',$1,1,'course_week','Week 1 check-in','Due Sunday, December 20.',
        '2026-12-14T00:00:00-05:00','2026-12-20T23:59:00-05:00', now()),
      ('retro',$1,null,'date','Retro','Due Sat, Feb 20.',
        '2027-02-12T21:00:00-05:00','2027-02-20T23:59:00-05:00', now()),
      ('fall',$2,1,'course_week','Fall check-in','Due Sep 20.',
        '2026-09-14T00:00:00-04:00','2026-09-20T23:59:00-04:00', now())`,
    [WINTER, FALL],
  );
  await db.exec(`set batch0.migration_now = '${NOW}'`);
  return db;
}

function fmt(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
}

async function nyDays(db: PGlite, where: string, params: unknown[] = []) {
  const { rows } = await db.query<{ id: string; day: string; dow: number; t: string; mins: number }>(
    `select id, to_char(starts_at at time zone 'America/New_York','YYYY-MM-DD') as day,
            extract(isodow from starts_at at time zone 'America/New_York')::int as dow,
            to_char(starts_at at time zone 'America/New_York','HH24:MI') as t,
            (extract(epoch from ends_at - starts_at) / 60)::int as mins
       from events where ${where} order by starts_at`,
    params,
  );
  return rows;
}

test("Winter moves to January 4 – March 5, 2027 with every session on the same weekday at 8 p.m.", async () => {
  const db = await setup();
  try {
    await db.exec(migration);

    const cohort = (await db.query<any>(
      `select starts_on::text, ends_on::text, status,
              to_char(applications_close_at at time zone 'America/New_York','YYYY-MM-DD HH24:MI') as close
         from cohorts where id=$1`, [WINTER])).rows[0];
    assert.deepEqual(cohort, { starts_on: "2027-01-04", ends_on: "2027-03-05", status: "upcoming", close: "2027-01-02 18:59" });

    const ws = await nyDays(db, "cohort_id=$1 and type='workshop'", [WINTER]);
    assert.deepEqual(ws.map((r) => r.day), MONDAYS.map((d) => addDays(d, 21)));
    assert.equal(ws[0].day, "2027-01-04");
    assert.equal(ws[8].day, "2027-03-01");
    assert(ws.every((r) => r.dow === 1 && r.t === "20:00" && r.mins === 60));

    const oh = await nyDays(db, "cohort_id=$1 and type='office_hours'", [WINTER]);
    assert.deepEqual(oh.map((r) => r.day), [
      "2027-01-07", "2027-01-14", "2027-01-21", "2027-01-28", "2027-02-04",
      "2027-02-11", "2027-02-18", "2027-02-25", "2027-03-04",
    ]);
    assert(oh.every((r) => r.dow === 4 && r.t === "20:00" && r.mins === 30), "office hours are all Thursdays again");

    const [demo] = await nyDays(db, "id='demo'");
    assert.deepEqual([demo.day, demo.dow, demo.t], ["2027-03-05", 5, "20:00"]);
  } finally {
    await db.close();
  }
});

test("written dates move in every format the Winter content uses, and the holiday note goes", async () => {
  const db = await setup();
  try {
    await db.exec(migration);
    const k = (await db.query<any>("select * from cohort_kickoff where cohort_id=$1", [WINTER])).rows[0];
    assert.equal(k.headline, "Kickoff: Monday, January 4");
    assert.equal(
      k.intro,
      "Winter runs January 4, 2027–March 5, 2027. Applications close Jan 2. Demo Day is Friday, March 5th.",
    );
    assert.equal(
      k.time_label,
      "Kickoff: Mon, Jan. 4 · 8–9 p.m. Eastern. Workshops: Mondays 8–9 p.m.; office hours: Thursdays 8–8:30 p.m. Eastern.",
    );
    // A same-month range keeps its short form; a range that was written with
    // both months keeps both.
    assert.equal(k.note, "Week 9 (Mar 1 – 5) is demo week. Week 3 runs Jan 18 – Jan 24.");
    assert.deepEqual(k.agenda, [{ title: "Kickoff", body: "Monday, January 4 at 8 p.m." }]);
    assert.deepEqual(k.checklist, [{ label: "Watch the intro before Dec 31", href: "/dashboard/course" }]);

    const ws1 = (await db.query<any>("select description from events where id='ws1'")).rows[0];
    assert.equal(ws1.description, "Monday, January 4 · 8–9 p.m. Eastern");
    const oh2 = (await db.query<any>("select title, description from events where id='oh2'")).rows[0];
    assert.deepEqual(oh2, { title: "Office hours", description: "Bring your questions." });
    const demo = (await db.query<any>("select description from events where id='demo'")).rows[0];
    assert.equal(demo.description, "Friday, March 5, 2027 · 8–9 p.m. Eastern");

    const modules = (await db.query<any>("select id, summary from modules order by id")).rows;
    assert.deepEqual(modules, [
      { id: "fm1", summary: "2026-09-14–2026-09-20" },
      { id: "m1", summary: "2027-01-04–2027-01-10" },
      { id: "m9", summary: "2027-03-01–2027-03-05" },
    ]);
    const lesson = (await db.query<any>("select description, materials from lessons where id='l1'")).rows[0];
    assert.equal(lesson.description, "January 4, 2027–March 5, 2027. By March 5, 2027, I want a project.");
    assert.equal(lesson.materials[0].title, "Week 1 workbook (Jan 4 – 10)");
    assert.equal(lesson.materials[0].path, "course-launch/winter-2026/week-01-workbook.pdf");

    const r1 = (await db.query<any>("select description from resources where id='r1'")).rows[0];
    assert.equal(r1.description, "Publisher link checked 2026-09-14. Use it by Jan 31.", "only dates in the Winter window move");
  } finally {
    await db.close();
  }
});

test("assignments move three weeks later, even ones with a past due date", async () => {
  const db = await setup();
  try {
    await db.exec(migration);
    const rows = (await db.query<any>(
      `select id, instructions,
              to_char(opens_at at time zone 'America/New_York','YYYY-MM-DD HH24:MI') as opens,
              to_char(due_at at time zone 'America/New_York','YYYY-MM-DD HH24:MI') as due
         from course_assignments order by id`)).rows;
    assert.deepEqual(rows, [
      { id: "fall", instructions: "Due Sep 20.", opens: "2026-09-14 00:00", due: "2026-09-20 23:59" },
      { id: "intro", instructions: "Due Thu, Dec 31, before the cohort starts Jan 4.", opens: null, due: "2026-12-31 23:59" },
      { id: "retro", instructions: "Due Sat, Mar 13.", opens: "2027-03-05 21:00", due: "2027-03-13 23:59" },
      { id: "w1", instructions: "Due Sunday, January 10.", opens: "2027-01-04 00:00", due: "2027-01-10 23:59" },
    ]);
  } finally {
    await db.close();
  }
});

test("Fall rows and Winter events already held are untouched", async () => {
  const db = await setup();
  try {
    const before = (await db.query("select * from events where id in ('info','fall-ws') order by id")).rows;
    const fallBefore = (await db.query("select * from cohorts where id=$1", [FALL])).rows;
    const fallLesson = (await db.query("select * from lessons where id='fl1'")).rows;
    await db.exec(migration);
    const after = (await db.query("select * from events where id in ('info','fall-ws') order by id")).rows;
    assert.deepEqual(after, before);
    assert.deepEqual((await db.query("select * from cohorts where id=$1", [FALL])).rows, fallBefore);
    assert.deepEqual((await db.query("select * from lessons where id='fl1'")).rows, fallLesson);
  } finally {
    await db.close();
  }
});

test("running it twice moves the calendar once", async () => {
  const db = await setup();
  try {
    await db.exec(migration);
    const snapshot = async () => ({
      events: (await db.query("select id, starts_at, ends_at, title, description from events order by id")).rows,
      cohorts: (await db.query("select * from cohorts order by id")).rows,
      kickoff: (await db.query("select headline, intro, time_label, note, agenda, checklist from cohort_kickoff")).rows,
      lessons: (await db.query("select * from lessons order by id")).rows,
      assignments: (await db.query("select id, opens_at, due_at, instructions from course_assignments order by id")).rows,
    });
    const once = await snapshot();
    await db.exec(migration);
    assert.deepEqual(await snapshot(), once);
  } finally {
    await db.close();
  }
});

test("a Winter flipped to Active early goes back to Upcoming", async () => {
  const db = await setup({ status: "active" });
  try {
    await db.exec(migration);
    const { rows } = await db.query<any>("select status from cohorts where id=$1", [WINTER]);
    assert.equal(rows[0].status, "upcoming");
  } finally {
    await db.close();
  }
});

test("refuses a Winter with some other calendar, and changes nothing", async () => {
  const db = await setup({ startsOn: "2026-12-21", endsOn: "2027-02-19" });
  try {
    const before = (await db.query("select * from events order by id")).rows;
    await assert.rejects(db.exec(migration), /not the December 14 – February 12 calendar/);
    assert.deepEqual((await db.query("select * from events order by id")).rows, before);
    const { rows } = await db.query<any>("select starts_on::text from cohorts where id=$1", [WINTER]);
    assert.equal(rows[0].starts_on, "2026-12-21");
  } finally {
    await db.close();
  }
});

test("refuses a completed or cancelled Winter", async () => {
  const db = await setup({ status: "cancelled" });
  try {
    await assert.rejects(db.exec(migration), /Winter is cancelled/);
    const { rows } = await db.query<any>("select starts_on::text from cohorts where id=$1", [WINTER]);
    assert.equal(rows[0].starts_on, "2026-12-14");
  } finally {
    await db.close();
  }
});

test("a database without the Winter cohort is left alone", async () => {
  const db = await setup({ noWinter: true });
  try {
    const before = (await db.query("select * from cohorts order by id")).rows;
    await db.exec(migration);
    assert.deepEqual((await db.query("select * from cohorts order by id")).rows, before);
  } finally {
    await db.close();
  }
});
