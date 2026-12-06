// Start one Watcher session for a commit range, stream it, print and save the report.
//   node run.mjs --before <sha> --after <sha> [--reason "..."] [--out report.md] [--dry-run]
// Env: ANTHROPIC_API_KEY, WATCHER_REPO_TOKEN (fine-grained PAT, this repo only),
//      WATCHER_REPO (default jiayutee/CariGaji), WATCHER_BUDGET_USD (default 20),
//      WATCHER_AGENT_ID / WATCHER_ENVIRONMENT_ID / WATCHER_NOTEBOOK_ID (else .watcher-state.json).
import Anthropic from "@anthropic-ai/sdk";
import { writeFileSync } from "node:fs";
import { loadState } from "./lib.mjs";

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith("--")) acc.push([a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? true : all[i + 1]]);
  return acc;
}, []));

const state = loadState().resources;
const agentId = process.env.WATCHER_AGENT_ID || state["agent:commander"]?.id;
const agentVersion = process.env.WATCHER_AGENT_ID ? undefined : state["agent:commander"]?.version;
const environmentId = process.env.WATCHER_ENVIRONMENT_ID || state.environment?.id;
const notebookId = process.env.WATCHER_NOTEBOOK_ID || state["memory:notebook"]?.id;
const repo = process.env.WATCHER_REPO || "jiayutee/CariGaji";
const budget = process.env.WATCHER_BUDGET_USD || "20";
const SHA = /^[0-9a-f]{7,40}$/;
const before = String(args.before ?? ""), after = String(args.after ?? "");

if (!SHA.test(before) || !SHA.test(after)) { console.error("need --before <sha> and --after <sha>"); process.exit(2); }
for (const [k, v] of Object.entries({ agentId, environmentId, notebookId })) {
  if (!v) { console.error(`missing ${k}: run setup.mjs first or set the WATCHER_* variables`); process.exit(2); }
}
const dry = Boolean(args["dry-run"]);
if (!dry && !process.env.WATCHER_REPO_TOKEN) { console.error("missing WATCHER_REPO_TOKEN"); process.exit(2); }

const kickoff = [
  `Review commit range ${before}..${after} of ${repo}.`,
  `Reason for this run: ${typeof args.reason === "string" ? args.reason : "push to main"}.`,
  "The repository is mounted at /workspace/carigaji at the HEAD of the range.",
  "Follow your instructions and finish with the report format they define.",
].join("\n");

const params = {
  agent: agentVersion ? { type: "agent", id: agentId, version: agentVersion } : agentId,
  environment_id: environmentId,
  title: `watcher ${before.slice(0, 7)}..${after.slice(0, 7)}`,
  metadata: { app: "carigaji-watcher", range: `${before.slice(0, 12)}..${after.slice(0, 12)}` },
  budget: { type: "limit", max_list_cost: { amount: String(Math.round(Number(budget) * 100)), currency: "USD" } },
  resources: [
    {
      type: "github_repository",
      url: `https://github.com/${repo}`,
      mount_path: "/workspace/carigaji",
      authorization_token: process.env.WATCHER_REPO_TOKEN ?? "<redacted>",
      checkout: { type: "commit", sha: after },
    },
    { type: "memory_store", memory_store_id: notebookId, access: "read_write",
      instructions: "Your notebook. Read /known-issues.md first. Save /runs/<UTC date>-<short sha>.md after each run and keep /known-issues.md current. Never store tokens or keys." },
  ],
};

if (dry) {
  const shown = structuredClone(params);
  shown.resources[0].authorization_token = "<redacted>";
  console.log(JSON.stringify({ session: shown, kickoff }, null, 2));
  process.exit(0);
}

const client = new Anthropic();
const session = await client.beta.sessions.create(params);
console.error(`session ${session.id}\ntrace: https://platform.claude.com/workspaces/default/sessions/${session.id}`);

let lastMessage = "";
const stream = await client.beta.sessions.events.stream(session.id);  // stream first,
await client.beta.sessions.events.send(session.id, {                  // then send the kickoff
  events: [{ type: "user.message", content: [{ type: "text", text: kickoff }] }],
});

loop: for await (const ev of stream) {
  switch (ev.type) {
    case "agent.message": {
      const text = ev.content.filter((b) => b.type === "text").map((b) => b.text).join("");
      if (text) { lastMessage = text; console.error(`[commander] ${text.slice(0, 200).replace(/\n/g, " ")}`); }
      break;
    }
    case "session.thread_created":
      console.error(`[thread] ${ev.agent_name} started`); break;
    case "agent.tool_use":
    case "agent.mcp_tool_use":
      // Unattended: a call the server could not judge safe is denied, never blanket-allowed.
      if (ev.evaluated_permission === "ask") {
        console.error(`[denied] ${ev.name ?? ev.type}`);
        await client.beta.sessions.events.send(session.id, {
          events: [{ type: "user.tool_confirmation", tool_use_id: ev.id, result: "deny" }] });
      }
      break;
    case "session.status_idle":
      if (ev.stop_reason?.type === "budget_reached") console.error("[budget] cap reached, stopping");
      if (ev.stop_reason?.type !== "requires_action") break loop;
      break;
    case "session.status_terminated":
      console.error("[terminated]"); break loop;
  }
}

// The report file is the source of truth; the last message is the fallback.
let report = lastMessage;
for (let attempt = 0; attempt < 4; attempt++) {
  const files = await client.beta.files.list({ scope_id: session.id, betas: ["managed-agents-2026-04-01"] });
  const f = files.data.find((x) => x.filename === "report.md");
  if (f) { report = Buffer.from(await (await client.beta.files.download(f.id)).arrayBuffer()).toString("utf8"); break; }
  await new Promise((r) => setTimeout(r, 2000));
}
const out = typeof args.out === "string" ? args.out : "report.md";
writeFileSync(out, report || "# CariGaji Watcher: no report produced\n\nWATCHER_STATUS: findings\nFIX_BRANCHES: none\n");
console.log(report);
console.error(`report saved to ${out}`);
