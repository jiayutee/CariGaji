---
name: carigaji-traffic-audit
description: How to find network-traffic problems in CariGaji: request volume to Supabase, polling and realtime, bundle size, caching, and latency of the live site. Use when asked about network load, slow loading, request spikes, bundle growth, or after a change touching data fetching.
---

# CariGaji traffic audit

Two halves: what the code will ask the network to do (static review of the diff), and what the live site actually does (measured with `probe.sh`). Report both, and keep them separate.

## 1. Static review of BASE..HEAD

Search the changed lines (`git diff BASE..HEAD`) for:

- **Per-row queries**: a `supabase.from(...)` call inside `.map`, `forEach`, a loop, or a component rendered once per list item. Should be one `.in('id', ids)` or a join. Highest-value finding: cost scales with rows times users.
- **Polling**: `setInterval`, `setTimeout` loops, recursive refetch. Needs a visible interval, a cleanup, a pause when the tab is hidden, and backoff on error. An interval under 15 s on a screen many users sit on is a finding.
- **Realtime**: `.channel(...).subscribe()` without `removeChannel`/`unsubscribe` in the effect cleanup (leaks one websocket subscription per navigation); a channel with no filter on a busy table.
- **Over-fetching**: `.select('*')` on wide tables, lists with no `.limit()` or range, images or avatars fetched at full size, signed URLs regenerated on every render.
- **Refetch storms**: an effect whose dependency list contains an object or array literal (new identity every render), so it refetches on every render; a refetch on every keystroke without debounce.
- **Bundle**: new top-level imports of heavy libraries into `carigaji-app.jsx`. Employer and admin code must stay behind `lazy()`; anything that pulls them into the main chunk is a regression. Compare `dist/assets/*.js` sizes between BASE and HEAD builds (see below).
- **Service worker** (`public/service-worker.js`): a change to caching strategy or cache name that can serve stale code or refetch everything.

## 2. Measured, with probe.sh

`bash probe.sh <base-url>` (find the script with `find / -name probe.sh -path "*carigaji-traffic-audit*" 2>/dev/null`; it ships in this skill folder). It prints, for the app shell and its JS/CSS assets: HTTP status, redirects, time to first byte, total time, bytes transferred, `content-encoding`, `cache-control`, and the sum of JS+CSS bytes.

Run it against `https://carigaji.jiayutee.workers.dev` (canonical) and, if reachable, `https://jiayutee.github.io/CariGaji/`. Flags to raise:

- Any non-200 for `/`, `/en`, `/bm`, `/ch`, or an asset referenced by `index.html`.
- Hashed assets (`/assets/*-<hash>.js`) without `cache-control: ... immutable` or a long max-age: every visit re-downloads them.
- `index.html` cached for long: users get stale code after a deploy.
- Responses not compressed (`content-encoding` missing for js/css).
- Time to first byte over 800 ms from the container, or total JS+CSS over 600 KB gzipped for the entry route.
- More than one redirect hop on the entry URL.

To compare bundle size across the range: build BASE and HEAD in separate worktrees (`git worktree add /tmp/base BASE`, `npm ci && npm run build` in each) and diff `du -b dist/assets/*.js`.

## What you cannot see

You have no access to Supabase logs or Cloudflare analytics from here, so you cannot count real requests per user. Say so; give the static estimate (requests per page view as a function of list size) and label it an estimate.

## Output

Per the investigator format. For each finding give the request-count or byte arithmetic, not just "this is inefficient".
