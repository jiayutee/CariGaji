# Watcher viewer

A local web page that runs the CariGaji Watcher on a commit range and shows what it does as it
happens: every tool call and its output, which calls were blocked, the cost/time stats, and the final
report with a clean/findings verdict. Use it to try the Watcher **before merging** the workflow, and
any time after to replay a range on your own machine.

```bash
node tools/watcher-viewer/server.mjs --demo     # canned run, uses nothing: see the interface
node tools/watcher-viewer/server.mjs            # real run with your Claude Code login (uses your plan)
```

Open http://127.0.0.1:4747, pick a base and head (defaults `HEAD~5` and `HEAD`), press **Run**.

- Needs the `claude` CLI installed and signed in (`npm i -g @anthropic-ai/claude-code`, then `claude`).
- Runs in a **throwaway git worktree** at the head commit, so your working tree is never touched.
  The current `.claude/skills` and `.github/watcher` are copied in, so ranges older than the Watcher still work.
- Uses the **same prompt and the same `--allowedTools` / `--disallowedTools` as the workflow** (read
  from `.github/workflows/watcher.yml`). A tool call CI would refuse shows as **blocked** here, so
  you can fix the allowlist before merging. Local runs use `claude -p`'s strict mode; CI uses the
  action's auto mode, which is slightly more permissive.
- Report-only by default (`git commit` and `git push` are denied). Tick **Allow fix branches** to let it
  push `watcher/*` branches to `origin` with your own git credentials.
- Binds to 127.0.0.1 only and rejects other Host headers. Each run is saved under
  `tools/watcher-viewer/runs/<time>/` (git-ignored): `events.jsonl` and `report.md`.
- It does not open issues; only the workflow does.
