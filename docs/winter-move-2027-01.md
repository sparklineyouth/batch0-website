# Winter moves to January 4, 2027

Decided December 14, 2026: Winter 2026 starts **Monday, January 4, 2027** instead of Monday, December 14, 2026. The whole calendar slides three weeks (21 days, so every weekday stays the same) and the program keeps its nine weeks.

| | Before | After |
|---|---|---|
| Program | Dec 14, 2026 – Feb 12, 2027 | **Jan 4 – Mar 5, 2027** |
| Applications close | Sat Dec 12, 6:59 p.m. ET | **Sat Jan 2, 6:59 p.m. ET** |
| Late entry (if set) | — | 21 days later |
| Workshops, Mon 8–9 p.m. ET | Dec 14 … Feb 8 | **Jan 4 … Mar 1** |
| Office hours, Thu 8–8:30 p.m. ET | Dec 17 … Feb 11 (Dec 23, 30 on Wednesday) | **Jan 7 … Mar 4, all Thursdays** |
| Demo Day, Fri 8–9 p.m. ET | Feb 12 | **Mar 5** |
| Status | (whatever it was; Active → Upcoming) | Upcoming |

The whole window is Eastern Standard Time (daylight time starts March 14, 2027), so 8 p.m. stays 8 p.m.

## What changes it

`supabase/migrations/0112_winter_starts_january.sql`, tested by `lib/winter-move-migration-db.test.ts`. It moves, for the Winter cohort only:

- the cohort's dates, application close and late-entry deadline; an early **Active** status goes back to **Upcoming**;
- every Winter event that hasn't started yet (events already held keep their date and recording);
- every dated Winter assignment, including ones with work handed in (every move is later, so nothing becomes late);
- dates written in Winter text: event titles and descriptions, the kickoff page, module, lesson, resource and assignment text, the catch-up plan. It understands "Monday, December 14", "Dec. 14", "December 14, 2026", "Feb 8 – 12", "December 23 and 30", "February 12th" and "2026-12-14", and only moves dates between December 1, 2026 and February 28, 2027. The sentence announcing the December holiday office-hour moves is removed.

It refuses to run if Winter has some calendar other than Dec 14 – Feb 12 (and does nothing if it already reads Jan 4 – Mar 5), so it is safe to run twice.

## Applying it

**Do this before 8 p.m. ET on December 14**, or tonight's Week 1 workshop still shows as live for enrolled students.

Merging the pull request to `main` runs it: Supabase's GitHub integration applies new migrations on push. Or, from a checkout with production credentials, `npm run db:migrate -- --apply`. Or paste the file into the Supabase SQL editor and run it.

Then open `/admin/cohorts`, open Winter and press **Save** without changing anything. Saving re-derives course-week assignment windows from the new start date (`recomputeCourseWeekDates`) and clears the site-config cache straight away instead of within five minutes.

## Read back

Run in the SQL editor after applying. All three should look right before you tell families.

```sql
-- 1. The cohort.
select name, status, starts_on, ends_on,
       applications_close_at at time zone 'America/New_York' as applications_close_et,
       late_entry_until at time zone 'America/New_York' as late_entry_et
from public.cohorts where id = 'e3db019a-e723-4614-a5a1-1c2868883f42';

-- 2. The live calendar: 9 Monday workshops, 9 Thursday office hours, a Friday Demo Day.
select type, to_char(starts_at at time zone 'America/New_York', 'Dy Mon DD YYYY HH12:MI am') as starts_et, title
from public.events where cohort_id = 'e3db019a-e723-4614-a5a1-1c2868883f42'
order by starts_at;

-- 3. Winter text that still reads like the old calendar (should return no rows).
select src, id, t from (
  select 'event' src, id::text, concat_ws(' | ', title, description) t
    from public.events where cohort_id = 'e3db019a-e723-4614-a5a1-1c2868883f42'
  union all select 'kickoff', cohort_id::text, concat_ws(' | ', headline, intro, time_label, note, agenda::text, checklist::text)
    from public.cohort_kickoff where cohort_id = 'e3db019a-e723-4614-a5a1-1c2868883f42'
  union all select 'module', id::text, concat_ws(' | ', title, summary)
    from public.modules where cohort_id = 'e3db019a-e723-4614-a5a1-1c2868883f42'
  union all select 'lesson', l.id::text, concat_ws(' | ', l.title, l.description, l.materials::text)
    from public.lessons l join public.modules m on m.id = l.module_id
    where m.cohort_id = 'e3db019a-e723-4614-a5a1-1c2868883f42'
  union all select 'resource', id::text, concat_ws(' | ', title, description)
    from public.resources where cohort_id = 'e3db019a-e723-4614-a5a1-1c2868883f42'
  union all select 'assignment', id::text, concat_ws(' | ', title, instructions)
    from public.course_assignments where cohort_id = 'e3db019a-e723-4614-a5a1-1c2868883f42'
) x
where t ~* '\m(Dec(ember)?\.?\s+([1-9]|1[0-9]|2[01])(?![0-9])|12/(1[2-9]|2[01])\M|2026-12-(0[1-9]|1[0-9]|2[01])|Feb(ruary)?\.?\s+12\M|holiday|christmas|new year)';
```

Query 3 also catches an event already held before the move (its old date is true), so read the rows rather than counting them.

## What it does not change

- **Workbook PDFs and Markdown files in Storage.** They carry their dates inside the file, and storage objects aren't overwritten. See "After the January move" in `docs/cohort-readiness.md`.
- **Messages.** Announcements, emails and texts already sent, and anything already queued in `email_outbox` / `sms_outbox`, keep the old dates. Tell accepted and enrolled families yourself, and check the queue:
  ```sql
  -- Emails waiting to go to anyone who applied to or enrolled in Winter.
  select o.send_after at time zone 'America/New_York' as sends_et, t.name as template,
         coalesce(o.subject_override, t.subject) as subject, o.to_email
  from public.email_outbox o left join public.email_templates t on t.id = o.template_id
  where o.status = 'pending'
    and o.user_id in (select user_id from public.enrollments where cohort_id = 'e3db019a-e723-4614-a5a1-1c2868883f42'
                      union select user_id from public.applications where cohort_id = 'e3db019a-e723-4614-a5a1-1c2868883f42')
  order by o.send_after;
  ```
  Templates are shared, so also search `email_templates` for a hard-coded "December 14" or "Feb 12".
- **The name.** The cohort is still called "Winter 2026", which is now its 2027 run. Renaming it also renames its Stripe product (`/admin/cohorts` → Save).
- **Refunds.** The policy in force on each family's payment date governs. A start date moved three weeks is a material change to what they bought, so decide what you offer anyone who can no longer make it before you email.

## Calendar notes

- Monday **January 18** (Martin Luther King Jr. Day) and Monday **February 15** (Presidents' Day) are Week 3 and Week 7 workshops. Schools are closed; an evening session is usually fine, but say so when you send the schedule.
- The December 24/31 holiday problem is gone: no Winter session falls in the holidays any more.
