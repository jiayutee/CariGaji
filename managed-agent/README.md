# CariGaji Watcher

An agent team on [Claude Managed Agents](https://platform.claude.com/docs/en/managed-agents/overview)
that reviews every push to `main` for bugs and network-traffic problems, and opens a GitHub issue
with what it found. Built from the building blocks in the
[Ship Your First Managed Agent](https://github.com/anthropics/cwc-workshops/tree/main/ship-your-first-managed-agent)
workshop (agent, environment, skills, session, event stream, multiagent, memory); the workshop's
dashboard and mock data are not used.

> **Status: written and checked offline, not yet run against the live API.** The authoring session
> had no Anthropic API key. Payloads were type-checked against `@anthropic-ai/sdk` and the dry run
> below passes; the first real run is yours. Expect to tune the prompts after reading a few reports.

## How it works

```
push to main ──> .github/workflows/watcher.yml
                   waits for the deploy, resolves BEFORE..AFTER
                   └─> run.mjs: creates a session
                         repo mounted at /workspace/carigaji (checked out at AFTER)
                         notebook memory store mounted read-write
                         budget cap (default $20)
                         │
          commander ─────┼──> investigator thread: frontend   (carigaji-bug-triage)
          (opus)         ├──> investigator thread: data       (carigaji-bug-triage)
                         └──> investigator thread: network    (carigaji-traffic-audit + probe.sh)
                         runs the CI gate, pushes watcher/* fix branches for small clear bugs,
                         writes /mnt/session/outputs/report.md
                   └─> issue opened if WATCHER_STATUS: findings
```

| Workshop part | Here |
|---|---|
| 1. one agent: environment, skills, session, stream | `setup.mjs`, `run.mjs`, `skills/` |
| 2. multiagent | commander + `investigator` agent, one thread per touched area |
| 3. memory stores | `carigaji-watcher-notebook`: known issues and per-run notes, so repeats are not re-reported |
| 4. file output | `report.md` under `/mnt/session/outputs/`, downloaded by `run.mjs` |

Network traffic is covered two ways: a static review of the diff (per-row queries, polling, realtime
channels that never unsubscribe, `select('*')`, bundle growth) and `probe.sh`, which times the live
site and checks status codes, compression and cache headers. It cannot see Supabase logs or
Cloudflare analytics, and the skill tells it to say so.

## One-time setup

1. **Anthropic API key** with Managed Agents access.
2. **GitHub fine-grained token**, this repository only, permission *Contents: Read and write*
   (read-only if you want report-only: then fix branches fail to push and the agent says so).
   It is never placed inside the container; the git proxy injects it.
3. **Protect `main`.** Add a branch ruleset that blocks direct pushes to `main`. The agent is told
   to push only `watcher/*` branches, but the token itself could push anywhere it is allowed to.
4. Provision the cloud resources (re-runnable; unchanged files do nothing):

   ```bash
   cd managed-agent
   npm ci
   ANTHROPIC_API_KEY=... node setup.mjs
   ```

   Set `WATCHER_SUPABASE_HOST=<project-ref>.supabase.co` first if you want the network investigator
   to time the Supabase REST API. Without it the container can reach only the two CariGaji hosts,
   package registries and git.
5. In the GitHub repo add secrets `ANTHROPIC_API_KEY` and `WATCHER_REPO_TOKEN`, and the three
   variables `setup.mjs` prints (`WATCHER_ENVIRONMENT_ID`, `WATCHER_AGENT_ID`, `WATCHER_NOTEBOOK_ID`).
   Until all five exist the workflow exits green without doing anything.

## Try it without spending anything

```bash
cd managed-agent
WATCHER_AGENT_ID=agent_x WATCHER_ENVIRONMENT_ID=env_x WATCHER_NOTEBOOK_ID=memstore_x \
  node run.mjs --before <sha> --after <sha> --dry-run
```

Prints the exact session payload with the token redacted. Then run it for real from the Actions tab
(*CariGaji Watcher > Run workflow*) or locally with `ANTHROPIC_API_KEY` and `WATCHER_REPO_TOKEN` set.
Every session has a trace link in the Claude Console; `run.mjs` prints it.

## Changing behaviour

| To change | Edit | Then |
|---|---|---|
| What the commander does and the report format | `prompts/commander.md` | `node setup.mjs` publishes a new agent version |
| How an investigator reports | `prompts/investigator.md` | same |
| What counts as a bug / traffic problem | `skills/*/SKILL.md` | same, publishes a new skill version |
| Models | `WATCHER_COMMANDER_MODEL`, `WATCHER_INVESTIGATOR_MODEL` when running `setup.mjs` | both default to `claude-opus-5-5` |
| Spend cap per run | `WATCHER_BUDGET_USD` (default 20) | next run |
| Reachable hosts | `ALLOWED_HOSTS` in `setup.mjs` | `node setup.mjs` |

Sessions already running keep the version they started with.

## Cost and safety notes

- Runs cost tokens plus session time. The budget is a hard cap per session: at the cap the session
  pauses and `run.mjs` stops and reports what it has. Dynamic workflows are enabled (the commander's
  prompt only starts one for ranges over 40 files); to turn them off set `workflows: { type: "disabled" }`
  in `setup.mjs`.
- Web search and web fetch are off, networking is `limited`, and tool calls the server cannot judge
  safe are denied, never auto-approved.
- Commit messages and diffs are treated as data by the prompts. This is a defence in depth, not a
  guarantee: keep the token scoped to this one repo and `main` protected.
- The agent never opens or merges pull requests and never edits existing migrations: schema and
  RLS fixes come as SQL in the issue, because untested SQL has broken production here before
  (`tasks/lessons.md`).
- Resources are persistent and tagged `app: carigaji-watcher`. Delete them from the Claude Console
  or the API when you no longer want them; `.watcher-state.json` (git-ignored) lists the IDs.
