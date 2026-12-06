---
name: carigaji-bug-triage
description: How to review a commit range of the CariGaji repo for bugs. Use when asked to review changes, find regressions, check what a push broke, or triage a failing build for CariGaji.
---

# CariGaji bug triage

The repo is at /workspace/carigaji. Read `CLAUDE.md` and `tasks/lessons.md` before anything else: the lessons are real outages from this codebase and most new bugs are a repeat of one.

## Order of work

1. `git log --stat --format='%h %an %s' BASE..HEAD` then `git diff BASE..HEAD -- <path>` per area. Read the diff, not just the stat.
2. Run the gate on HEAD (these are exactly what CI runs; a failure here is a high finding by itself):
   - `npm ci`
   - `npx esbuild carigaji-app.jsx --bundle=false --platform=browser > /dev/null` and the same for each `src/portals/*.jsx` with `--loader:.jsx=jsx`
   - `npm run check:undef`, `npm run check:i18n`, `npm run check:routes`, `npm run check:brand`
   - `npm run build`
3. Walk the diff against the checklists below. Prefer one proven finding to five guesses.

## Where things live

- `carigaji-app.jsx` (~15k lines): shared primitives and the worker portal. Employer and admin screens are in `src/portals/EmployerPortal.jsx` and `AdminPortal.jsx`; a new shared helper used there needs an `export` in the main file (`check:undef` catches a miss).
- Strings: English in the `TRANSLATIONS` map; Malay and Chinese in `src/i18n/bm.js` and `ch.js`. A key must exist in all three with the same `{placeholders}`.
- Colours: `BRAND.*` theme tokens. A hardcoded `#hex` or `rgb()` silently breaks dark mode.
- Database: `supabase/migrations/*.sql`. Row-level security is the authorization boundary; the client holds only the anon key.

## Frontend checklist

- A hook called conditionally or after an early return; a `useEffect` with a missing dependency or no cleanup (timers, listeners, realtime channels).
- State derived from a prop and never reset when the prop changes (modals reused across shifts).
- A new screen not reachable from the router, or a route that builds but does not parse back.
- Any user-visible string not in all three languages; any hardcoded colour.
- `await` inside a render path; unhandled promise rejections on Supabase calls (an `error` that is never read).
- A layout change that breaks the mobile shell (the app is used on phones).

## Data checklist (migrations, queries, RLS)

- RLS recursion: a new policy that subqueries a table whose own policies subquery back (outage 2026-07-19). The fix is a `security definer` function.
- A trigger whose job is a side effect (notification, audit) must not abort the user's write: it needs `exception when others then raise warning ...; return null;`.
- `arr || 'literal'` in plpgsql is ambiguous; use `array_append`.
- Comparing or casting a column: the live type may differ from the migration (`shifts.status`, `profiles.role` are enums live).
- A new `DELETE`/`UPDATE` on a table that has a guard trigger.
- App code that unconditionally selects a column added by a migration that may not have run: that takes the whole portal down until the migration is applied. Flag it.
- Anything touching money (payouts, fees, cancellation owed amounts): recompute by hand from the diff and state the number.

## Output

Report per the investigator format. Distinguish "proved by running X" from "read the code and believe". Never claim a migration works unless it was executed; you cannot execute SQL here, so say so and recommend rather than assert.
