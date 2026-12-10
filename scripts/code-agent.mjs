// Creates, or updates to match src/codeagent.js, the Managed Agents environment, agent and vault that
// change hand-made sites for edits by email, and records their ids in code-agent.json. Commit that.
//
//   ANTHROPIC_API_KEY=... KMCP_CLOUDFLARE_TOKEN=... node scripts/code-agent.mjs
//
// KMCP_CLOUDFLARE_TOKEN (a Cloudflare API token that can deploy kmp-previews) is only needed the first
// time, or to replace it; it's stored in the vault and reaches the agent only at api.cloudflare.com.
import Anthropic from "@anthropic-ai/sdk";
import { readFileSync, writeFileSync } from "node:fs";
import { AGENT, ENVIRONMENT } from "../src/codeagent.js";

const file = new URL("../code-agent.json", import.meta.url);
const ids = JSON.parse(readFileSync(file, "utf8"));
const client = new Anthropic();
const token = process.env.KMCP_CLOUDFLARE_TOKEN;
const save = () => writeFileSync(file, JSON.stringify(ids, null, 2) + "\n");

if (ids.environment_id) await client.beta.environments.update(ids.environment_id, ENVIRONMENT);
else ids.environment_id = (await client.beta.environments.create(ENVIRONMENT)).id;
save();

const agent = ids.agent_id ? await client.beta.agents.update(ids.agent_id, AGENT) : await client.beta.agents.create(AGENT);
ids.agent_id = agent.id;
save();

if (!ids.vault_id) ids.vault_id = (await client.beta.vaults.create({ display_name: "kmcp sites" })).id;
save();
if (token) {
  if (ids.credential_id) {
    await client.beta.vaults.credentials.update(ids.credential_id, { vault_id: ids.vault_id, auth: { type: "environment_variable", secret_value: token } });
  } else {
    const cred = await client.beta.vaults.credentials.create(ids.vault_id, {
      display_name: "Cloudflare: deploy kmp-previews",
      auth: {
        type: "environment_variable",
        secret_name: "CLOUDFLARE_API_TOKEN",
        secret_value: token,
        networking: { type: "limited", allowed_hosts: ["api.cloudflare.com"] },
        injection_location: { header: true },
      },
    });
    ids.credential_id = cred.id;
  }
  save();
} else if (!ids.credential_id) {
  console.log("No KMCP_CLOUDFLARE_TOKEN: the agent can't deploy until you run this again with one.");
}
console.log(`agent ${agent.id} version ${agent.version}, environment ${ids.environment_id}, vault ${ids.vault_id}`);
