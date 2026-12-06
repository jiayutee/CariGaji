// Replays a canned stream-json session so the viewer can be tried without using any plan usage.
// Usage (by server.mjs): node demo.mjs <report path>
import { writeFileSync } from "node:fs";
const reportPath = process.argv[2];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const text = (t) => out({ type: "assistant", message: { content: [{ type: "text", text: t }] } });
const tool = (id, name, input) => out({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
const result = (id, content, is_error = false) => out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error }] } });

out({ type: "system", subtype: "init", model: "demo", tools: ["Bash", "Read", "Grep"], cwd: process.cwd() });
await sleep(400); text("Reading CLAUDE.md and the lessons file first, then listing the commits in the range.");
tool("t1", "Read", { file_path: "CLAUDE.md" }); await sleep(500); result("t1", "# Workflow Orchestration\n- Plan Mode Default ...");
tool("t2", "Bash", { command: "git log --stat --format='%h %an %s' abc1234..def5678", description: "List commits" }); await sleep(600);
result("t2", "def5678 jiayutee fix: cookie bubble\n carigaji-app.jsx | 12 ++++++------\n");
text("One commit, frontend only. Running the gate."); 
tool("t3", "Bash", { command: "npm run check:undef" }); await sleep(700); result("t3", "undef-check: ok");
tool("t4", "Bash", { command: "curl -sS https://carigaji.jiayutee.workers.dev | head -c 200" }); await sleep(500);
result("t4", "Permission denied: this command is not in the allowed tools (demo of a blocked call).", true);
tool("t5", "Bash", { command: "bash .claude/skills/carigaji-traffic-audit/probe.sh https://carigaji.jiayutee.workers.dev" }); await sleep(900);
result("t5", "== probe\n/ 200 ttfb=0.21s\n== total JS+CSS transferred: 62112 bytes");
text("Checking the diff for polling and per-row queries.");
tool("t6", "Grep", { pattern: "setInterval|\\.channel\\(", path: "carigaji-app.jsx" }); await sleep(500); result("t6", "carigaji-app.jsx:4210: .channel('notifications')");
const report = `# CariGaji Watcher: abc1234..def5678, 1 findings (0 high)

| Severity | Area | Finding | Evidence | Fix |
|---|---|---|---|---|
| medium | network | Realtime channel never unsubscribed | carigaji-app.jsx:4210 | add removeChannel in the effect cleanup |

Gate: undef ok, i18n ok, routes ok, brand ok, build ok. Probe: 200 on all routes, TTFB 0.21s, JS+CSS 62,112 bytes.

**Ruled out:** no per-row queries; no new polling.

(This is a canned demo report.)

WATCHER_STATUS: findings
FIX_BRANCHES: none
`;
writeFileSync(reportPath, report);
text("Report written."); await sleep(200);
out({ type: "result", subtype: "success", is_error: false, duration_ms: 5200, num_turns: 7, total_cost_usd: 0, result: "done" });
