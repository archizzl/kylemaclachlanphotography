// Edits by email (src/edits.js): receiving, checking the sender, triage, editing, replies and
// billing. Runs against a throwaway local D1, with a scripted stand-in for the Claude API.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import worker, { checkEditJob, runEditJob } from "../src/worker.js";
import { authResults, groupThreads, newText, priceOf, receiveEmail } from "../src/edits.js";
import { costReport } from "../src/costs.js";

let proxy, env, sent;

before(async () => {
  proxy = await getPlatformProxy({ persist: false, environment: undefined });
  sent = [];
  env = {
    ...proxy.env,
    ADMIN_PASSWORD: "admin-secret-pw",
    ASSETS: undefined,
    EDITS: undefined,
    EMAIL: { send: async m => (sent.push(m), { messageId: `<sent-${sent.length}@cf>` }) },
  };
  const dir = new URL("../migrations/", import.meta.url);
  for (const name of readdirSync(dir).filter(n => n.endsWith(".sql")).sort()) {
    const sql = readFileSync(new URL(name, dir), "utf8").replace(/--.*$/gm, "").split(";").map(s => s.trim()).filter(Boolean);
    for (const s of sql) await env.DB.prepare(s).run();
  }
  const add = (username, domain, email) =>
    env.DB.prepare("INSERT INTO users (username, display_name, first_name, password_hash, domain, domain_cost_cents, domain_since, email, created_at) VALUES (?, ?, ?, 'x', ?, 1000, '2026-01-01', ?, ?)")
      .bind(username, `${username}'s blog`, username, domain, email, new Date().toISOString())
      .run();
  await add("maya", "maya.com", "maya@gmail.com");
  await add("nodomain", "", "nd@gmail.com");
  await add("brb", "brbti.me", "beth@gmail.com"); // has a hand-made site (SITES in src/preview.js)
});
after(() => proxy?.dispose());

function rawEmail({ from = "Maya <maya@gmail.com>", subject = "font please", body = "can you make my blog serif?", id = "m1@gmail.com", inReplyTo = "", dmarc = "pass", authserv = "mx.cloudflare.net", extra = "" }) {
  return [
    `Authentication-Results: ${authserv}; spf=pass; dkim=pass; dmarc=${dmarc}`,
    `From: ${from}`,
    "To: maya@kylemaclachlanphotography.org",
    `Subject: ${subject}`,
    `Message-ID: <${id}>`,
    inReplyTo ? `In-Reply-To: <${inReplyTo}>\r\nReferences: <${inReplyTo}>` : "",
    extra,
    "Content-Type: text/plain; charset=utf-8",
    "",
    body,
  ]
    .filter(l => l !== "")
    .join("\r\n")
    .replace("charset=utf-8\r\n", "charset=utf-8\r\n\r\n");
}

function message(raw, to = "maya@kylemaclachlanphotography.org") {
  const headerText = raw.split("\r\n\r\n")[0];
  const headers = new Headers();
  for (const l of headerText.split("\r\n")) headers.append(l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1).trim());
  const m = { to, from: "bounce@gmail.com", headers, raw: new Response(raw).body, forwarded: [], rejected: null };
  m.forward = async addr => m.forwarded.push(addr);
  m.setReject = r => (m.rejected = r);
  return m;
}

// A stand-in for the Anthropic client: triage answers in order, then edit turns in order.
function fakeClient({ triage = [], edit = [] }) {
  const calls = { triage: [], edit: [] };
  const usage = { input_tokens: 1000, output_tokens: 200 };
  return {
    calls,
    messages: {
      create: async req => {
        calls.triage.push(req);
        return { model: "claude-haiku-5-5", stop_reason: "end_turn", usage, content: [{ type: "text", text: JSON.stringify(triage.shift()) }] };
      },
    },
    beta: {
      messages: {
        create: async req => {
          calls.edit.push(structuredClone(req));
          const next = edit.shift();
          return { model: "claude-sonnet-5-5", stop_reason: next.stop || "tool_use", usage, content: next.content };
        },
      },
    },
  };
}
const use = (id, name, input) => ({ type: "tool_use", id, name, input });
const job = id => env.DB.prepare("SELECT * FROM edit_jobs WHERE id = ?").bind(id).first();
const look = async () => JSON.parse((await env.DB.prepare("SELECT look_json FROM users WHERE username = 'maya'").first()).look_json || "{}");

test("reads Cloudflare's own authentication results, not a copy the sender added", () => {
  assert.deepEqual(authResults("Authentication-Results: mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass\r\nAuthentication-Results: evil; dmarc=pass\r\n\r\nhi"), {
    authserv: "mx.cloudflare.net",
    dmarc: "pass",
  });
  assert.equal(authResults("Authentication-Results: mx.cloudflare.net;\r\n  spf=fail; dmarc=fail\r\n\r\n").dmarc, "fail");
  assert.equal(authResults("From: a@b.c\r\n\r\nAuthentication-Results: mx.cloudflare.net; dmarc=pass").dmarc, "none");
});

test("keeps only the new part of a reply", () => {
  assert.equal(newText("yes the blue one\n\nOn Tue, Dec 9, 2026 at 10:00 kmcp wrote:\n> which blue?"), "yes the blue one");
  assert.equal(newText("a\n> quoted\nb"), "a\nb");
});

test("prices responses by model", () => {
  assert.equal(priceOf("claude-haiku-5-5", { input_tokens: 1e6, output_tokens: 1e6 }), 0.6);
  assert.equal(priceOf("claude-sonnet-5-5", { input_tokens: 1e6, output_tokens: 1e6, cache_read_input_tokens: 1e6 }), 12.1);
});

test("only friends with a domain have an address; everything to them is forwarded", async () => {
  const started = [];
  for (const to of ["nobody@kylemaclachlanphotography.org", "nodomain@kylemaclachlanphotography.org"]) {
    const m = message(rawEmail({}), to);
    assert.equal((await receiveEmail(m, env, id => started.push(id))).status, "rejected");
    assert.ok(m.rejected);
    assert.deepEqual(m.forwarded, []);
  }
  assert.deepEqual(started, []);
});

test("emails not verifiably from the friend are forwarded but never run", async () => {
  const started = [];
  const cases = [
    [rawEmail({ id: "s1@x", dmarc: "fail" }), /dmarc=fail/],
    [rawEmail({ id: "s2@x", authserv: "evil.example" }), /not verified/],
    [rawEmail({ id: "s3@x", from: "someone@else.com" }), /not maya@gmail.com/],
    [rawEmail({ id: "s4@x", extra: "Auto-Submitted: auto-replied" }), /automatic/],
  ];
  for (const [raw, why] of cases) {
    const m = message(raw);
    const r = await receiveEmail(m, env, id => started.push(id));
    assert.equal(r.status, "ignored");
    assert.match(r.reason, why);
    assert.deepEqual(m.forwarded, ["reactionfutureinstitute@gmail.com"]);
    assert.equal((await job(r.jobId)).body, "");
  }
  assert.deepEqual(started, []);
});

test("a clear request is triaged, made, replied to and billed", async () => {
  sent.length = 0;
  const started = [];
  const r = await receiveEmail(message(rawEmail({ id: "fix1@gmail.com" })), env, id => started.push(id));
  assert.equal(r.status, "queued");
  assert.deepEqual(started, [r.jobId]);
  assert.equal((await receiveEmail(message(rawEmail({ id: "fix1@gmail.com" })), env, () => {})).status, "duplicate");

  const client = fakeClient({
    triage: [{ decision: "fix", reason: "font change", question: "" }],
    edit: [
      { content: [use("t1", "get_site", {})] },
      { content: [use("t2", "set_look", { set: { siteFont: "serif", font: "serif", text: "not-a-colour" } })] },
      { content: [use("t3", "finish", { outcome: "done", reply: "Hi maya, your blog is in serif now.", reason: "" })] },
    ],
  });
  const out = await runEditJob(env, r.jobId, client);
  assert.equal(out.status, "done");
  assert.deepEqual(await look(), { font: "serif", siteFont: "serif" });

  // The tool result told the model which value was refused.
  const lastReq = client.calls.edit.at(-1);
  assert.match(JSON.stringify(lastReq.messages.at(-1)), /rejected.*not-a-colour/);
  assert.equal(lastReq.model, "claude-sonnet-5-5");
  assert.equal(lastReq.fallbacks, "default");
  assert.match(client.calls.triage[0].messages[0].content, /can you make my blog serif/);

  const j = await job(r.jobId);
  assert.equal(j.status, "done");
  assert.equal(j.look_before, "{}");
  assert.equal(j.reply_message_id, "sent-1@cf");
  // Haiku once, Sonnet three times.
  assert.ok(Math.abs(j.cost_usd - (priceOf("claude-haiku-5-5", { input_tokens: 1000, output_tokens: 200 }) + 3 * priceOf("claude-sonnet-5-5", { input_tokens: 1000, output_tokens: 200 }))) < 1e-9);
  assert.equal(j.billed_usd, j.cost_usd);

  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "maya@gmail.com");
  assert.equal(sent[0].from.email, "maya@kylemaclachlanphotography.org");
  assert.equal(sent[0].subject, "Re: font please");
  assert.equal(sent[0].headers["In-Reply-To"], "<fix1@gmail.com>");
  assert.match(sent[0].text, /serif now/);
});

test("a reply in the same thread sees the conversation, and can undo", async () => {
  sent.length = 0;
  const r = await receiveEmail(message(rawEmail({ id: "fix2@gmail.com", subject: "Re: font please", body: "actually undo that", inReplyTo: "sent-1@cf" })), env, () => {});
  const client = fakeClient({
    triage: [{ decision: "fix", reason: "undo", question: "" }],
    edit: [{ content: [use("u1", "restore_previous_look", {})] }, { content: [{ type: "text", text: "Done, it's back how it was." }], stop: "end_turn" }],
  });
  assert.equal((await runEditJob(env, r.jobId, client)).status, "done");
  assert.deepEqual(await look(), {});
  assert.match(client.calls.triage[0].messages[0].content, /earlier email[\s\S]*make my blog serif[\s\S]*serif now[\s\S]*actually undo that/);
  assert.equal(sent[0].subject, "Re: font please");
  assert.equal(sent[0].headers.References, "<sent-1@cf> <fix2@gmail.com>");
});

test("an unclear request gets a question back", async () => {
  sent.length = 0;
  const r = await receiveEmail(message(rawEmail({ id: "ask1@gmail.com", body: "fix my post" })), env, () => {});
  const out = await runEditJob(env, r.jobId, fakeClient({ triage: [{ decision: "ask", reason: "which post", question: "Which post do you mean?" }] }));
  assert.equal(out.status, "asked");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, "Which post do you mean?");
});

test("anything for Archie goes to the escalation inbox, and the friend hears so", async () => {
  sent.length = 0;
  const r = await receiveEmail(message(rawEmail({ id: "esc1@gmail.com", subject: "billing", body: "can I talk to archie about my bill" })), env, () => {});
  const out = await runEditJob(env, r.jobId, fakeClient({ triage: [{ decision: "escalate", reason: "wants archie", question: "" }] }));
  assert.equal(out.status, "escalated");
  assert.equal(sent.length, 2);
  assert.equal(sent[0].to, "maya@gmail.com");
  assert.match(sent[0].text, /Archie/);
  assert.equal(sent[1].to, "reactionfutureinstitute+kmcp-escalate@gmail.com");
  assert.equal(sent[1].replyTo, "maya@gmail.com");
  assert.equal(sent[1].subject, "[kmcp] maya: billing");
  assert.match(sent[1].text, /wants archie[\s\S]*talk to archie/);
});

test("a failure ends the job and goes to Archie", async () => {
  sent.length = 0;
  const r = await receiveEmail(message(rawEmail({ id: "err1@gmail.com" })), env, () => {});
  const broken = { messages: { create: async () => { throw new Error("overloaded"); } } };
  const out = await runEditJob(env, r.jobId, broken);
  assert.equal(out.status, "failed");
  assert.match(out.reason, /overloaded/);
  assert.equal(sent.length, 2);
  assert.equal(await runEditJob(env, r.jobId, broken).then(x => x.status), "failed"); // not run twice
  assert.equal(sent.length, 2);
});

test("past the daily limit, emails go straight to Archie", async () => {
  sent.length = 0;
  const r = await receiveEmail(message(rawEmail({ id: "lim1@gmail.com" })), env, () => {});
  const client = fakeClient({});
  const out = await runEditJob({ ...env, EDIT_DAILY_LIMIT_USD: "0.000001" }, r.jobId, client);
  assert.equal(out.status, "escalated");
  assert.match(out.reason, /daily limit/);
  assert.equal(client.calls.triage.length, 0);
});

test("edits are billed in the month they happened, times the markup", async () => {
  const r = await receiveEmail(message(rawEmail({ id: "mk1@gmail.com" })), env, () => {});
  await runEditJob({ ...env, EDIT_MARKUP: "3" }, r.jobId, fakeClient({ triage: [{ decision: "ask", reason: "", question: "?" }] }));
  const j = await job(r.jobId);
  assert.ok(Math.abs(j.billed_usd - 3 * j.cost_usd) < 1e-12);

  const at = Date.UTC(2026, 10, 15);
  const report = costReport({ mine: [], everyone: [], myUploads: [], allUploads: [], edits: [{ at, dollars: 0.25 }, { at, dollars: 0.5 }], start: Date.UTC(2026, 9, 1), now: Date.UTC(2026, 11, 2) });
  const nov = report.months.find(m => m.month === "2026-11");
  assert.equal(nov.edits, 0.75);
  assert.equal(nov.editCount, 2);
  assert.equal(nov.total, 0.75);
  assert.equal(report.allTime.edits, 0.75);
});

test("archie records a friend's email next to their domain, and sees the jobs", async () => {
  const cookies = [];
  const go = async (path, init = {}) => {
    const res = await worker.fetch(
      new Request(`https://kylemaclachlanphotography.org${path}`, { redirect: "manual", ...init, headers: { "cf-connecting-ip": "7.7.7.7", cookie: cookies.join("; "), ...(init.headers || {}) } }),
      env,
      { waitUntil() {} }
    );
    for (const c of res.headers.getSetCookie()) cookies.push(c.split(";")[0]);
    return res;
  };
  await go("/admin/login", { method: "POST", body: new URLSearchParams({ password: "admin-secret-pw" }) });
  const id = (await env.DB.prepare("SELECT id FROM users WHERE username = 'maya'").first()).id;
  const form = (email, domain = "maya.com") => go(`/admin/users/${id}/domain`, { method: "POST", body: new URLSearchParams({ domain, cost: "10", since: "2026-01-01", email }) });
  assert.match(await (await form("maya@gmail.com, not an email")).text(), /not doesn(&#39;|')t look like an email/);
  const page = await (await form("Maya.New@Gmail.com, maya@work.org maya.new@gmail.com")).text();
  assert.match(page, /maya@kylemaclachlanphotography\.org, answering maya\.new@gmail\.com, maya@work\.org/);
  assert.match(page, /value="maya\.new@gmail\.com, maya@work\.org"/);
  assert.match(page, /id="more-\d+" hidden/);
  assert.match(page, /edits by email/);
  // The emails themselves, not the triage's summary.
  assert.match(page, /can I talk to archie about my bill/);
  assert.match(page, /sent to archie/);
  assert.doesNotMatch(page, /wants archie/);
  assert.equal((await env.DB.prepare("SELECT email FROM users WHERE id = ?").bind(id).first()).email, "maya.new@gmail.com, maya@work.org");
  // Either address works.
  const r = await receiveEmail(message(rawEmail({ id: "work1@work.org", from: "Maya <maya@work.org>" })), env, () => {});
  assert.equal(r.status, "queued");
  await form("maya@gmail.com");
});

test("jobs are grouped into conversations by the emails they reply to", () => {
  const j = (id, message_id, refs = "", reply_message_id = "", user_id = 1) => ({ id, user_id, message_id, refs, reply_message_id });
  const threads = groupThreads([j(4, "d", "c"), j(1, "a", "", "r1"), j(2, "b"), j(3, "c", "a r1", "r3"), j(5, "e", "a", "", 2)]);
  assert.deepEqual(threads.map(t => t.jobs.map(x => x.id)), [[5], [1, 3, 4], [2]]);
});

// A stand-in for Managed Agents sessions: finished says what the session's finish call was, if any.
function fakeSessions(client, { status = "idle", finish = null, stop = "end_turn" } = {}) {
  const calls = { create: [], send: [] };
  client.beta.sessions = {
    create: async req => (calls.create.push(req), { id: "sesn_1", status: "running" }),
    retrieve: async () => ({ id: "sesn_1", status, usage: { input_tokens: 5000, output_tokens: 1000, list_cost: { amount: "37", currency: "USD" } } }),
    events: {
      list: async (id, q) => ({
        data: q.types[0] === "agent.custom_tool_use"
          ? finish ? [{ type: "agent.custom_tool_use", name: "finish", input: finish }] : []
          : [{ type: "session.status_idle", stop_reason: { type: stop } }],
      }),
      send: async (id, req) => calls.send.push(req),
    },
  };
  return calls;
}

test("a change to a hand-made site runs as a coding session, then replies and bills the whole cost", async () => {
  sent.length = 0;
  const codeEnv = { ...env, CODE_AGENT_ID: "agent_1", CODE_ENVIRONMENT_ID: "env_1", CODE_VAULT_ID: "vlt_1", GITHUB_TOKEN: "ghp_test" };
  const raw = rawEmail({ id: "code1@gmail.com", from: "Beth <beth@gmail.com>", subject: "Brbtime update", body: "please give take the quiz a slight drop shadow" });
  const r = await receiveEmail(message(raw, "brb@kylemaclachlanphotography.org"), codeEnv, () => {});
  const client = fakeClient({ triage: [{ decision: "code", reason: "shadow on brbti.me quiz words", question: "" }] });
  const calls = fakeSessions(client, { status: "running" });
  const out = await runEditJob(codeEnv, r.jobId, client);
  assert.equal(out.status, "coding");
  assert.equal(sent.length, 0);
  const req = calls.create[0];
  assert.equal(req.agent, "agent_1");
  assert.deepEqual(req.vault_ids, ["vlt_1"]);
  assert.equal(req.resources[0].url, "https://github.com/archizzl/kylemaclachlanphotography");
  assert.equal(req.resources[0].authorization_token, "ghp_test");
  assert.match(req.initial_events[0].content[0].text, /https:\/\/brbti\.me[\s\S]*slight drop shadow/);
  assert.ok(Number(req.budget.max_list_cost.amount) >= 50);

  // Still working: nothing sent yet.
  assert.equal((await checkEditJob(codeEnv, r.jobId, { client })).status, "coding");
  assert.equal(sent.length, 0);

  fakeSessions(client, { finish: { outcome: "done", reply: "Hi Beth, the quiz words have a faint shadow now: https://brbti.me/poems", reason: "commit abc123" } });
  const done = await checkEditJob(codeEnv, r.jobId, { client });
  assert.equal(done.status, "done");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "beth@gmail.com");
  assert.match(sent[0].text, /faint shadow/);
  const j = await job(r.jobId);
  assert.equal(j.session_id, "sesn_1");
  assert.ok(j.cost_usd > 0.37 && j.cost_usd < 0.38); // triage plus the session's 37 cents
  assert.equal((await checkEditJob(codeEnv, r.jobId, { client })).status, "done"); // settled once
  assert.equal(sent.length, 1);
});

test("a coding session that stops without finishing goes to Archie", async () => {
  sent.length = 0;
  const codeEnv = { ...env, CODE_AGENT_ID: "agent_1", CODE_ENVIRONMENT_ID: "env_1", GITHUB_TOKEN: "ghp_test" };
  const r = await receiveEmail(message(rawEmail({ id: "code2@gmail.com", from: "beth@gmail.com" }), "brb@kylemaclachlanphotography.org"), codeEnv, () => {});
  const client = fakeClient({ triage: [{ decision: "code", reason: "", question: "" }] });
  fakeSessions(client, { status: "running" });
  await runEditJob(codeEnv, r.jobId, client);
  fakeSessions(client, { stop: "budget_reached" });
  const out = await checkEditJob(codeEnv, r.jobId, { client });
  assert.equal(out.status, "failed");
  assert.match(out.reason, /spending limit/);
  assert.equal(sent[1].to, "reactionfutureinstitute+kmcp-escalate@gmail.com");
});

test("code changes go to Archie when there's no hand-made site or nothing is set up", async () => {
  sent.length = 0;
  const r1 = await receiveEmail(message(rawEmail({ id: "code3@gmail.com" })), env, () => {});
  const out1 = await runEditJob({ ...env, CODE_AGENT_ID: "a", CODE_ENVIRONMENT_ID: "e", GITHUB_TOKEN: "t" }, r1.jobId, fakeClient({ triage: [{ decision: "code", reason: "", question: "" }] }));
  assert.match(out1.reason, /no hand-made site/);
  const r2 = await receiveEmail(message(rawEmail({ id: "code4@gmail.com", from: "beth@gmail.com" }), "brb@kylemaclachlanphotography.org"), env, () => {});
  const out2 = await runEditJob({ ...env, GITHUB_TOKEN: "" }, r2.jobId, fakeClient({ triage: [{ decision: "code", reason: "", question: "" }] }));
  assert.equal(out2.status, "escalated");
  assert.match(out2.reason, /aren't set up/);
});

test("replies call a friend by their preferred name, which settings saves keep", async () => {
  const id = (await env.DB.prepare("SELECT id FROM users WHERE username = 'maya'").first()).id;
  await env.DB.prepare("UPDATE users SET preferred_name = 'Mai' WHERE id = ?").bind(id).run();
  const r = await receiveEmail(message(rawEmail({ id: "pn1@gmail.com" })), env, () => {});
  // Saving settings without preferred_name (as agents and the edit model do) leaves it alone.
  const client = fakeClient({
    triage: [{ decision: "fix", reason: "", question: "" }],
    edit: [
      { content: [use("s1", "set_settings", { display_name: "maya's notebook" })] },
      { content: [use("s2", "finish", { outcome: "done", reply: "Hi Mai, renamed.", reason: "" })] },
    ],
  });
  await runEditJob(env, r.jobId, client);
  assert.match(client.calls.triage[0].messages[0].content, /call them: Mai/);
  assert.equal((await env.DB.prepare("SELECT preferred_name FROM users WHERE id = ?").bind(id).first()).preferred_name, "Mai");
  await env.DB.prepare("UPDATE users SET preferred_name = '', display_name = 'maya''s blog' WHERE id = ?").bind(id).run();
});
