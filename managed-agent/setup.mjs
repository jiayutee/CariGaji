// One-time (and re-runnable) provisioning of the CariGaji Watcher on Claude Managed Agents.
//   ANTHROPIC_API_KEY=... node setup.mjs
// Creates: environment, two skills, a notebook memory store, an investigator agent
// and the commander (coordinator) agent. Re-running with unchanged files does nothing;
// editing a prompt or skill publishes a new agent / skill version.
import Anthropic, { toFile } from "@anthropic-ai/sdk";
import { createReadStream } from "node:fs";
import { basename, join, relative } from "node:path";
import {
  COMMANDER_MODEL, HERE, INVESTIGATOR_MODEL, METADATA, NAME,
  dirFingerprint, listFiles, loadState, read, saveState, sync,
} from "./lib.mjs";

const client = new Anthropic();

// Hosts the container may reach. Package registries and git are covered separately.
// The Supabase host is optional: set WATCHER_SUPABASE_HOST=<ref>.supabase.co to let
// the network investigator time the REST API (anon key only, read-only GETs).
const ALLOWED_HOSTS = [
  "carigaji.jiayutee.workers.dev",
  "jiayutee.github.io",
  ...(process.env.WATCHER_SUPABASE_HOST ? [process.env.WATCHER_SUPABASE_HOST] : []),
];

// 1. Environment: where the container runs. limited = deny by default.
async function setupEnvironment() {
  const config = {
    type: "cloud",
    networking: { type: "limited", allow_package_managers: true, allowed_hosts: ALLOWED_HOSTS },
  };
  return sync("environment", config,
    () => client.beta.environments.create({ name: `${NAME}-env`, config, metadata: METADATA }),
    (id) => client.beta.environments.update(id, { config }));
}

// 2. Skills: folders uploaded once; a changed folder becomes a new skill version.
async function setupSkill(folder) {
  const dir = join(HERE, "skills", folder);
  const files = () => Promise.all(listFiles(dir).map((f) =>
    toFile(createReadStream(f), `${folder}/${relative(dir, f)}`)));
  const id = await sync(`skill:${folder}`, dirFingerprint(dir),
    async () => client.skills.create({ display_name: `${folder} (${NAME})`, files: await files() }),
    async (skillId) => client.skills.versions.create(skillId, { files: await files() }));
  return { type: "custom", skill_id: id, version: "latest" };
}

// 3. Memory: the commander's notebook, mounted read-write into every session.
async function setupNotebook() {
  return sync("memory:notebook", "v1", () => client.beta.memoryStores.create({
    name: `${NAME}-notebook`,
    description: "CariGaji Watcher notes: findings already reported, per-run summaries, known issues.",
    metadata: METADATA,
  }));
}

const toolset = {
  type: "agent_toolset_20260401",
  default_config: { enabled: true, permission_policy: { type: "auto" } },
  // The job needs the repo and the CariGaji hosts, not the open web.
  configs: [{ name: "web_fetch", enabled: false }, { name: "web_search", enabled: false }],
};

// 4. Investigator: read-only specialist the commander runs one thread per area.
async function setupInvestigator(skills) {
  const config = { name: `${NAME}-investigator`, model: INVESTIGATOR_MODEL,
    system: read("prompts/investigator.md"), tools: [toolset], skills, metadata: METADATA };
  return sync("agent:investigator", config,
    () => client.beta.agents.create(config),
    async (id) => client.beta.agents.update(id, {
      version: (await client.beta.agents.retrieve(id)).version, ...config }));
}

// 5. Commander: coordinator with the investigator on its roster.
async function setupCommander(skills, investigatorId) {
  const config = {
    name: `${NAME}-commander`, model: COMMANDER_MODEL, system: read("prompts/commander.md"),
    tools: [toolset], skills, metadata: METADATA,
    multiagent: {
      type: "multiagent_20261001",
      subagents: {
        type: "enabled",
        predefined_agents: [investigatorId],
        inline_agents: { type: "disabled" },
      },
      // On for a team of agents; the commander's prompt only starts a run for ranges over 40 files.
      // Every agent in a run spends tokens: sessions carry a budget (run.mjs). To turn off:
      // workflows: { type: "disabled" }.
      workflows: { type: "enabled", predefined_agents: [investigatorId], inline_agents: { type: "disabled" } },
    },
  };
  return sync("agent:commander", { ...config, investigatorId },
    () => client.beta.agents.create(config),
    async (id) => client.beta.agents.update(id, {
      version: (await client.beta.agents.retrieve(id)).version, ...config }));
}

const environmentId = await setupEnvironment();
const skills = [await setupSkill("carigaji-bug-triage"), await setupSkill("carigaji-traffic-audit")];
const notebookId = await setupNotebook();
const investigatorId = await setupInvestigator(skills);
const commanderId = await setupCommander(skills, investigatorId);

// The commander must be re-fetched to pin the version sessions will use.
const commander = await client.beta.agents.retrieve(commanderId);
const state = loadState();
state.resources["agent:commander"].version = commander.version;
saveState(state);

console.log("\nSet these as GitHub repository variables (Settings > Secrets and variables > Actions > Variables):");
console.log(`  WATCHER_ENVIRONMENT_ID=${environmentId}`);
console.log(`  WATCHER_AGENT_ID=${commanderId}`);
console.log(`  WATCHER_NOTEBOOK_ID=${notebookId}`);
console.log(`\nLocal runs read ${basename(new URL("./.watcher-state.json", import.meta.url).pathname)} automatically.`);
