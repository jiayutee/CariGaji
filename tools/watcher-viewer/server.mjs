// Local live viewer for the CariGaji Watcher. Runs the same prompt, skills and tool
// allowlist as .github/workflows/watcher.yml, but on your computer with your own
// Claude Code login, and streams what the agent does to a web page.
//   node tools/watcher-viewer/server.mjs [--demo] [--port 4747]
// Binds to 127.0.0.1 only. Nothing is deployed and nothing is sent anywhere but Claude.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, createWriteStream } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../..");
const argv = process.argv.slice(2);
const DEMO = argv.includes("--demo");
const PORT = Number(argv[argv.indexOf("--port") + 1]) || 4747;
const CLAUDE = process.env.WATCHER_CLAUDE_BIN || "claude";
const SHA_OR_REF = /^[A-Za-z0-9._~^\/-]{1,80}$/;

// The viewer must test what CI will run, so read the allowlist from the workflow itself.
function workflowTools() {
  const yml = readFileSync(join(REPO, ".github/workflows/watcher.yml"), "utf8");
  const pick = (flag) => {
    const m = yml.match(new RegExp(`--${flag} "([^"]+)"`));
    if (!m) throw new Error(`could not find --${flag} in .github/workflows/watcher.yml`);
    return m[1];
  };
  return { allowed: pick("allowedTools"), disallowed: pick("disallowedTools") };
}

const git = (args, cwd = REPO) => spawnSync("git", args, { cwd, encoding: "utf8" });
const resolveRef = (ref) => {
  if (!SHA_OR_REF.test(ref)) return null;
  const r = git(["rev-parse", "--verify", `${ref}^{commit}`]);
  return r.status === 0 ? r.stdout.trim() : null;
};

let run = null; // { id, events, clients, child, worktree, done }
const emit = (ev) => {
  if (!run) return;
  run.events.push(ev);
  run.log?.write(JSON.stringify(ev) + "\n");
  for (const res of run.clients) res.write(`data: ${JSON.stringify(ev)}\n\n`);
};
const note = (text, level = "info") => emit({ type: "watcher", kind: "status", level, text });

function startRun({ before, after, allowFixes }) {
  const id = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = join(HERE, "runs", id);
  mkdirSync(outDir, { recursive: true });
  run = { id, events: [], clients: new Set(), child: null, worktree: null, done: false,
          log: createWriteStream(join(outDir, "events.jsonl")) };
  emit({ type: "watcher", kind: "start", before, after, allowFixes, demo: DEMO, id });

  const worktree = join(outDir, "worktree");
  note(`Creating a throwaway worktree at ${after.slice(0, 7)}`);
  const wt = git(["worktree", "add", "--detach", worktree, after]);
  if (wt.status !== 0) { note(`git worktree failed: ${wt.stderr}`, "error"); return finish(1, outDir); }
  run.worktree = worktree;
  // The range may predate the watcher files, so overlay the current ones (as CI will have them on main).
  for (const p of [".claude/skills", ".github/watcher"]) {
    if (existsSync(join(REPO, p))) cpSync(join(REPO, p), join(worktree, p), { recursive: true });
  }

  const reportPath = join(outDir, "report.md");
  const tools = workflowTools();
  const disallowed = tools.disallowed + (allowFixes ? "" : ",Bash(git push:*),Bash(git commit:*),Bash(git checkout -b:*)");
  const prompt = [
    "Read .github/watcher/prompt.md and follow it exactly.",
    "",
    "Run details:",
    "- Repository: jiayutee/CariGaji",
    `- Range to review: ${before}..${after}`,
    "- Result of the deploy workflow for this commit: not applicable (local run)",
    "- Trigger: local viewer",
    `- Report path: ${reportPath} (write the report here instead of report.md)`,
    allowFixes ? "" : "- This is a report-only run: do not commit or push anything.",
  ].join("\n");

  const args = DEMO ? [join(HERE, "demo.mjs"), reportPath] : [
    "-p", prompt, "--output-format", "stream-json", "--verbose", "--max-turns", "60",
    "--allowedTools", tools.allowed, "--disallowedTools", disallowed,
  ];
  const bin = DEMO ? process.execPath : CLAUDE;
  note(`Starting ${DEMO ? "demo replay" : "claude -p"} (${DEMO ? "no API use" : "uses your plan"})`);
  const child = spawn(bin, args, { cwd: worktree, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  run.child = child;

  let buf = "";
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try { emit(JSON.parse(line)); } catch { note(line.slice(0, 300)); }
    }
  });
  child.stderr.on("data", (d) => note(String(d).slice(0, 500), "warn"));
  child.on("error", (e) => {
    note(e.code === "ENOENT"
      ? "`claude` not found. Install Claude Code (npm i -g @anthropic-ai/claude-code) and sign in, or run with --demo."
      : `spawn failed: ${e.message}`, "error");
    finish(1, outDir);
  });
  child.on("close", (code) => finish(code ?? 1, outDir, reportPath));
}

function finish(code, outDir, reportPath) {
  if (!run || run.done) return;
  run.done = true;
  if (reportPath && existsSync(reportPath)) emit({ type: "watcher", kind: "report", text: readFileSync(reportPath, "utf8") });
  else note("No report.md was produced.", "warn");
  if (run.worktree) { git(["worktree", "remove", "--force", run.worktree]); git(["worktree", "prune"]); }
  emit({ type: "watcher", kind: "done", code, dir: outDir });
  run.log.end();
}

const send = (res, code, body, type = "application/json") => {
  res.writeHead(code, { "content-type": type, "cache-control": "no-store" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
};

createServer((req, res) => {
  // Only the local page may talk to this server (blocks DNS-rebinding and cross-site posts).
  const host = req.headers.host ?? "";
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return send(res, 403, { error: "forbidden host" });
  const url = new URL(req.url, `http://${host}`);

  if (req.method === "GET" && url.pathname === "/") return send(res, 200, readFileSync(join(HERE, "index.html"), "utf8"), "text/html; charset=utf-8");

  if (req.method === "GET" && url.pathname === "/api/info") {
    const head = git(["rev-parse", "HEAD"]).stdout.trim();
    return send(res, 200, { demo: DEMO, head, branch: git(["branch", "--show-current"]).stdout.trim(), running: !!run && !run.done });
  }
  if (req.method === "GET" && url.pathname === "/api/commits") {
    const b = resolveRef(url.searchParams.get("before") ?? ""), a = resolveRef(url.searchParams.get("after") ?? "");
    if (!a || !b) return send(res, 400, { error: "unknown commit" });
    const out = git(["log", "--format=%h%x09%an%x09%s", "--stat=60", `${b}..${a}`]).stdout;
    return send(res, 200, { before: b, after: a, log: out.slice(0, 20000) });
  }
  if (req.method === "GET" && url.pathname === "/api/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    if (run) { for (const ev of run.events) res.write(`data: ${JSON.stringify(ev)}\n\n`); run.clients.add(res); req.on("close", () => run.clients.delete(res)); }
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/run") {
    if (!(req.headers["content-type"] ?? "").startsWith("application/json")) return send(res, 415, { error: "json only" });
    if (run && !run.done) return send(res, 409, { error: "a run is already in progress" });
    let body = ""; req.on("data", (d) => (body += d)); req.on("end", () => {
      let p; try { p = JSON.parse(body); } catch { return send(res, 400, { error: "bad json" }); }
      const before = resolveRef(String(p.before ?? "")), after = resolveRef(String(p.after ?? ""));
      if (!before || !after) return send(res, 400, { error: "unknown commit" });
      startRun({ before, after, allowFixes: p.allowFixes === true });
      send(res, 200, { ok: true });
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/stop") {
    if (run?.child && !run.done) { run.child.kill("SIGTERM"); note("Stopped by you.", "warn"); }
    return send(res, 200, { ok: true });
  }
  send(res, 404, { error: "not found" });
}).listen(PORT, "127.0.0.1", () => console.log(`Watcher viewer: http://127.0.0.1:${PORT}${DEMO ? "  (demo mode)" : ""}`));
