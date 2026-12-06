# CariGaji Watcher

After each deploy of `main`, [Claude Code](https://github.com/anthropics/claude-code-action) reviews
the commit range for bugs and network-traffic problems and opens a GitHub issue with what it found.
It runs on your Claude plan (Pro/Max) through an OAuth token, so there is no API billing; runs count
against your plan's usage limits.

> **Status: written and checked offline, not yet run.** The authoring session had no way to run
> GitHub Actions or authenticate to Claude. The workflow parses and the action's inputs, supported
> events and git-auth path were read from its source. The first real run is yours: expect to tune
> the prompt after reading a few reports.

## How it works

```
push to main -> "Deploy to GitHub Pages" completes -> .github/workflows/watcher.yml
   resolve range: previous successful deploy .. this commit
   claude-code-action (agent mode, prompt = .github/watcher/prompt.md)
      skills: .claude/skills/carigaji-bug-triage, carigaji-traffic-audit (+ probe.sh)
      runs the CI gate, probes the live site, checks open `watcher` issues so it does not repeat itself
      may push watcher/* fix branches for small, clear bugs
      writes report.md
   workflow opens an issue if the report says WATCHER_STATUS: findings
```

Network traffic is covered two ways: a static review of the diff (per-row queries, polling, realtime
channels that never unsubscribe, `select('*')`, bundle growth) and `probe.sh`, which times the live
site and checks status codes, compression and cache headers. It cannot see Supabase logs or
Cloudflare analytics, and the prompt tells it to say so.

## See it before merging

`node tools/watcher-viewer/server.mjs` opens a local page that runs the Watcher on any commit range with
your own Claude Code login and streams every tool call, blocked command and the final report. Add
`--demo` to see the interface with a canned run that uses nothing. Details: `tools/watcher-viewer/README.md`.

## One-time setup

1. On your own computer, signed in to Claude Code with your plan, run `claude setup-token` and copy
   the token it prints.
2. GitHub repo > Settings > Secrets and variables > Actions > **New repository secret**:
   name `CLAUDE_CODE_OAUTH_TOKEN`, value the token. Nothing else is needed; the workflow uses the
   built-in `GITHUB_TOKEN` to push branches and open issues.
3. Settings > Actions > General > Workflow permissions: allow **Read and write permissions**
   (the workflow also asks for them explicitly; an org policy can override that).
4. **Protect `main`** with a branch ruleset that blocks direct pushes. The agent is told, and
   configured, to push only `watcher/*` branches, but a ruleset is the real guarantee.
5. Merge the workflow to `main`. GitHub only fires `workflow_run` and `workflow_dispatch` from the
   file on the default branch. Until the secret exists the job exits green without doing anything.
6. Try it: Actions > *CariGaji Watcher* > Run workflow (optionally give `before` and `after` shas).

## Changing behaviour

| To change | Edit |
|---|---|
| What it does and the report format | `.github/watcher/prompt.md` |
| What counts as a bug or traffic problem | `.claude/skills/*/SKILL.md` |
| Which commands it may run | `--allowedTools` / `--disallowedTools` in the workflow |
| Model | add `--model <id>` to `claude_args` (a smaller model uses less of your plan) |
| Length of a run | `--max-turns` and `timeout-minutes` |

If the agent says a command was "not permitted", add a narrow rule for it to `--allowedTools`.

## Notes and limits

- Subscription limits are shared with your own Claude use. A long range on a large model can burn a
  lot of them; start with a smaller model if you hit the limit.
- Web search and unrestricted shell are not allowed. Commit messages and diffs are treated as data,
  but that is defence in depth, not a guarantee: keep `main` protected and the repo's write access tight.
- The agent never opens or merges pull requests and never edits existing migrations: schema and RLS
  fixes come as SQL in the issue, because untested SQL has broken production here before
  (`tasks/lessons.md`).
- Pushes made with `GITHUB_TOKEN` do not trigger other workflows, so fix branches get no CI run
  until you open a PR from them.
- A Managed Agents version of this (separate API billing, per-area investigator threads, a memory
  store) is in git history at commit `0d74834` on this branch, under `managed-agent/`.
