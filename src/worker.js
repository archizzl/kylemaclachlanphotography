/*
 * kylemaclachlanphotography.org: blog hosting for Archie's friends.
 *
 * Friends log in at /login and write posts and upload files in the dashboard (/dashboard).
 * Archie adds friends and resets passwords at /admin (ADMIN_PASSWORD secret).
 *
 * Posts live in D1. Uploaded files, and a .md copy of each published post, live in the FILES R2
 * bucket, which is served straight from its own domain (CDN_BASE), never through this Worker.
 *
 * Other sites read published posts through:
 *   /embed.js                   (static, in ./public) the one-line embed
 *   /<user>/posts.json          recent posts      /<user>/<slug>.json  one post
 *   /<user>/feed.xml            RSS               /<user>/feed.json    JSON Feed
 *   /<user>/images/<file>.json  one image with its alt text and caption
 */

import {
  adminCookie, checkPassword, clearAdminCookie, clearFails, createAgentKey, currentUser, endAllSessions, endSession,
  generatePassword, hashPassword, isAdmin, LOCKED_MESSAGE, lockedOut, MAX_ACCOUNT_FAILS, passwordProblem, recordFail, revokeAllAgentKeys, same,
  startSession, userFromAgentKey,
} from "./auth.js";
import { renderInline, renderMarkdown } from "./markdown.js";
import { cacheControlFor, checkUpload, cleanDomain, cleanFileText, cleanPost, cleanSettings, contentMatches, isImage, oneLineName, usernameProblem } from "./rules.js";
import { jsonFeed, postMarkdownFile, postMdKey, publicImage, publicPost, publicUser, rssFeed } from "./feeds.js";
import { frontPage as frontPageHtml, homePage, loadFront, loadHome } from "./home.js";
import { cleanLook } from "../public/app/stylekit.js";
import { slugify } from "./rules.js";
import { appBilling, costReport, loadCostData, nextRenewal, RATES, reportFor, storedNow } from "./costs.js";
import { measuredByMonth, syncR2Usage, syncStatus } from "./r2usage.js";
import { cleanFieldDefs, cleanPostFields, growChoices, hiddenClause, listQuery, parseJson } from "./fields.js";
import { adminLoginPage, adminPage, dashboardPage, loginPage, signupPage, signupThanksPage, simplePage } from "./pages.js";
import { acceptSignup, addKylePhoto, denySignup, kylePhotos, pendingSignups, removeKylePhoto, submitSignup, waitingFor } from "./signup.js";
import { cleanPreviewName, previewDomain, previewProblem, previewUrl, subdomainUrl, suggestedPreviewName } from "./preview.js";
import { html, json, now, readJson, redirect } from "./util.js";
import { checkCodeJob, cleanEmails, friendAddress, groupThreads, receiveEmail, runJob } from "./edits.js";

const PUBLIC_CACHE_SECONDS = 60;
// Per request, to keep each answer a sensible size; lists page through with ?offset= (embed.js
// does that by itself for data-list="all").
const MAX_LIST = 50;
const MAX_BRIEF = 1000;

export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, env, ctx);
    } catch (err) {
      console.error(err);
      if (new URL(request.url).pathname.startsWith("/api/")) return json({ error: "Something went wrong on our end. Try again." }, 500);
      return html(simplePage("something went wrong", "the site hit an error. try again in a minute."), 500);
    }
  },

  // Mail to <username>@ this domain (Email Routing's catch-all sends it here). See src/edits.js.
  async email(message, env, ctx) {
    await receiveEmail(message, env, jobId => startJob(env, ctx, jobId));
  },

  // Daily (see "triggers" in wrangler.jsonc): copy Cloudflare's R2 usage numbers into D1.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(syncR2Usage(env).then(s => s.error && console.error("R2 usage sync:", s.error)));
  },
};

// Edit jobs run in the EDITS Workflow (src/index.js), which can take minutes; without one (locally),
// they run after the response.
async function startJob(env, ctx, jobId) {
  if (env.EDITS) await env.EDITS.create({ id: `job-${jobId}`, params: { jobId } });
  else ctx.waitUntil(runEditJob(env, jobId));
}

export function runEditJob(env, jobId, client) {
  return runJob(env, jobId, { client, callApi: (method, path, body) => apiAs(env, jobId, method, path, body) });
}

export function checkEditJob(env, jobId, opts) {
  return checkCodeJob(env, jobId, opts);
}

// The dashboard API, called as an edit job's friend.
async function apiAs(env, jobId, method, path, body) {
  const user = await env.DB.prepare("SELECT u.* FROM users u JOIN edit_jobs j ON j.user_id = u.id WHERE j.id = ? AND u.disabled = 0").bind(jobId).first();
  if (!user) return { status: 403, data: { error: "This account is switched off." } };
  const url = new URL(path, String(env.SITE_ORIGIN || "https://kylemaclachlanphotography.org"));
  const request = new Request(url, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const res = await api(url.pathname, method, request, env, user, url);
  return { status: res.status, data: await res.json().catch(() => null) };
}

const cdnBase = env => String(env.CDN_BASE || "").replace(/\/+$/, "");
// The public address of this site. Set explicitly because wrangler dev rewrites the request's host.
const siteOrigin = (env, url) => String(env.SITE_ORIGIN || url.origin).replace(/\/+$/, "");

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method;

  // Send www to the bare domain.
  if (url.hostname.startsWith("www.")) {
    url.hostname = url.hostname.slice(4);
    return Response.redirect(url.toString(), 301);
  }

  // Locally there's no R2 custom domain, so the Worker stands in for it.
  if (path.startsWith("/_cdn/") && cdnBase(env).endsWith("/_cdn")) return localCdn(path.slice(6), env);

  // ---- the public front page ----
  if (path === "/" && (method === "GET" || method === "HEAD")) {
    // Old-style /?blog=<name> links go to /<name>.
    const legacy = url.searchParams.get("blog");
    if (legacy && /^[a-z0-9-]{1,30}$/.test(legacy)) {
      const page = url.searchParams.get("page");
      return Response.redirect(`${url.origin}/${legacy}${page ? `?page=${encodeURIComponent(page)}` : ""}`, 301);
    }
    return cachedPublic(request, ctx, () => frontColumns(env, url));
  }

  // ---- friends signing in ----
  if (path === "/login" && method === "GET") {
    if (await currentUser(env, request)) return redirect("/dashboard");
    return html(loginPage());
  }
  if (path === "/login" && method === "POST") return login(request, env);

  // ---- asking for a blog ----
  if (path === "/signup" && method === "GET") return html(signupPage({ origin: siteOrigin(env, url) }));
  if (path === "/signup" && method === "POST") {
    // signup.js asks for JSON; a plain form post (no JavaScript) gets a page back.
    const wantsJson = (request.headers.get("accept") || "").includes("application/json");
    const r = await submitSignup(request, env);
    if (wantsJson) return json(r.error ? { error: r.error } : { username: r.username, firstName: r.firstName }, r.error ? r.status : 200);
    if (r.error) return html(signupPage({ message: r.error }), r.status);
    return html(signupThanksPage(r));
  }
  if (path === "/logout") return redirect("/login", await endSession(env, request));
  if (path === "/dashboard" && method === "GET") {
    const user = await currentUser(env, request);
    if (!user) return redirect("/login");
    return html(dashboardPage(user, { cdnBase: cdnBase(env), origin: siteOrigin(env, url) }));
  }

  // ---- Archie ----
  if (path === "/admin" || path.startsWith("/admin/")) return admin(path, method, request, env);

  // ---- the dashboard's API ----
  if (path.startsWith("/api/")) {
    // Agents send an agent key; browsers send the login cookie.
    if (request.headers.has("authorization")) {
      const user = await userFromAgentKey(env, request);
      if (!user) return json({ error: "That agent key doesn't work. It may have been revoked; make a new one in the dashboard's settings." }, 401);
      // Keys can't manage keys or the password: those stay with the person.
      if (path === "/api/password" || path.startsWith("/api/keys")) return json({ error: "Agent keys can't do that. Ask the person to do it in their dashboard." }, 403);
      return api(path, method, request, env, user, url);
    }
    const user = await currentUser(env, request);
    if (!user) return json({ error: "You've been logged out. Reload the page and log in again." }, 401);
    // Cross-site pages can't send this header without a preflight we never allow, so it blocks forged requests.
    if (method !== "GET" && request.headers.get("x-kmp") !== "1") return json({ error: "Bad request." }, 400);
    return api(path, method, request, env, user, url);
  }

  // ---- what other sites read ----
  const pub = path.match(/^\/([a-z0-9-]{1,30})\/([a-z0-9-]{1,80})\.(json|xml)$/);
  if (pub && (method === "GET" || method === "HEAD")) return cachedPublic(request, ctx, () => publicRoute(pub[1], pub[2], pub[3], env, url));
  const img = path.match(/^\/([a-z0-9-]{1,30})\/images\/([a-z0-9._-]{1,100})\.json$/);
  if (img && (method === "GET" || method === "HEAD")) return cachedPublic(request, ctx, () => publicImageRoute(img[1], img[2], env));
  if (method === "OPTIONS" && (pub || img)) return new Response(null, { status: 204, headers: CORS });

  // ---- one blog's feed, and one post: /<blog>, /<blog>?tag=x, /<blog>/<post> ----
  const bp = path.match(/^\/([a-z0-9-]{1,30})(?:\/([a-z0-9-]{1,80}))?$/);
  if (bp && (method === "GET" || method === "HEAD")) {
    return cachedPublic(request, ctx, () => frontPage(env, url, { blog: bp[1], slug: bp[2] || "" }));
  }

  return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Not found", { status: 404 });
}

const PAGE_HEADERS = {
  "cache-control": `public, max-age=${PUBLIC_CACHE_SECONDS}`,
  "x-frame-options": "DENY",
  // For agents: where the setup guide is (people never see this).
  link: '</agents.md>; rel="alternate"; type="text/markdown"; title="guide for AI agents"',
};

// A blog's name goes to its own site, or else its site on this domain (hand-made or preview).
const withSites = (env, blogs) => blogs.map(b => ({ ...b, site_url: b.site_url || subdomainUrl(env, b) || "" }));

// The front page: blogs, contents, the selected post (/?post=<blog>/<post>) and photos.
async function frontColumns(env, url) {
  const post = String(url.searchParams.get("post") || "");
  const data = await loadFront(env, { post: /^[a-z0-9-]{1,30}\/[a-z0-9-]{1,80}$/.test(post) ? post : "" });
  data.blogs = withSites(env, data.blogs);
  return html(frontPageHtml(data, { cdnBase: cdnBase(env), origin: siteOrigin(env, url) }), 200, PAGE_HEADERS);
}

async function frontPage(env, url, { blog = "", slug = "" }) {
  const page = Math.max(1, parseInt(url.searchParams.get("page"), 10) || 1);
  const tag = String(url.searchParams.get("tag") || "").trim().slice(0, 100);
  const data = await loadHome(env, { blog, page, tag, slug });
  if (blog && !data.blogExists) {
    // /<blog name> also works, e.g. /archizzl for the blog called "archizzl": send it to /<username>.
    const { results } = await env.DB.prepare("SELECT username, display_name FROM users WHERE disabled = 0 AND display_name != ''").all();
    const match = results.filter(u => slugify(u.display_name) === blog);
    if (match.length === 1) return Response.redirect(`${url.origin}/${match[0].username}${slug ? `/${slug}` : ""}${url.search}`, 301);
    return html(simplePage("not found", `there's no blog called ${blog} here. <a href="/">see everything</a>.`), 404);
  }
  if (slug && !data.posts.length) {
    return html(simplePage("not found", `that post isn't here. <a href="/${blog}">see the rest of the blog</a>.`), 404);
  }
  data.blogs = withSites(env, data.blogs);
  return html(homePage(data, { cdnBase: cdnBase(env), origin: siteOrigin(env, url) }), 200, PAGE_HEADERS);
}

// ---- friend login ----

async function login(request, env) {
  if (await lockedOut(env, request)) return html(loginPage({ message: "Too many wrong passwords. Wait 15 minutes and try again." }), 429);
  const form = await request.formData();
  const username = String(form.get("username") || "").trim().toLowerCase();
  const password = String(form.get("password") || "");
  const user = await env.DB.prepare("SELECT * FROM users WHERE username = ?").bind(username).first();
  const ok = await checkPassword(password, user?.password_hash);

  // A locked account stays locked, even with the right password, until Archie sets a new one.
  if (user?.locked_at) return html(loginPage({ message: LOCKED_MESSAGE, username, locked: true }), 423);

  if (!user) {
    // A sign-up that's still waiting for Archie: say so, rather than "didn't match".
    const waiting = await waitingFor(env, username);
    if (waiting && (await checkPassword(password, waiting.password_hash))) {
      return html(loginPage({ message: "Your sign-up is still waiting for Archie.", username }), 403);
    }
  }
  if (!user || !ok) {
    await recordFail(env, request);
    if (!user) return html(loginPage({ message: "That username and password didn't match.", username }), 401);
    const row = await env.DB.prepare("UPDATE users SET failed_logins = failed_logins + 1 WHERE id = ? RETURNING failed_logins").bind(user.id).first();
    const fails = row?.failed_logins ?? MAX_ACCOUNT_FAILS;
    if (fails >= MAX_ACCOUNT_FAILS) {
      await env.DB.prepare("UPDATE users SET locked_at = ? WHERE id = ?").bind(now(), user.id).run();
      return html(loginPage({ message: LOCKED_MESSAGE, username, locked: true }), 423);
    }
    const left = MAX_ACCOUNT_FAILS - fails;
    return html(
      loginPage({ message: `That username and password didn't match. ${left} more wrong ${left === 1 ? "try" : "tries"} and the account locks.`, username }),
      401
    );
  }
  if (user.disabled) return html(loginPage({ message: "This account is disabled. Ask Archie.", username }), 403);
  await clearFails(env, request);
  if (user.failed_logins) await env.DB.prepare("UPDATE users SET failed_logins = 0 WHERE id = ?").bind(user.id).run();
  return redirect("/dashboard", await startSession(env, request, user.id));
}

// ---- admin ----

async function admin(path, method, request, env) {
  if (!env.ADMIN_PASSWORD) {
    return html(simplePage("not set up yet", "the admin password hasn't been set. run <code>npx wrangler secret put ADMIN_PASSWORD</code>."), 503);
  }
  if (path === "/admin/login" && method === "POST") {
    if (await lockedOut(env, request)) return html(adminLoginPage("Too many wrong passwords. Wait 15 minutes and try again."), 429);
    const given = String((await request.formData()).get("password") || "");
    if (!(await same(given, env.ADMIN_PASSWORD))) {
      await recordFail(env, request);
      return html(adminLoginPage("That password didn't work."), 401);
    }
    await clearFails(env, request);
    return redirect("/admin", await adminCookie(env, request));
  }
  if (path === "/admin/logout") return redirect("/admin", clearAdminCookie());
  if (!(await isAdmin(env, request))) {
    if (method === "GET" && path === "/admin") return html(adminLoginPage());
    return redirect("/admin");
  }

  if (path === "/admin" && method === "GET") return adminView(env);
  if (path === "/admin/sync-usage" && method === "POST") {
    const s = await syncR2Usage(env);
    const note = s.ok ? { text: `got ${s.days} days of usage from Cloudflare.` } : { text: `couldn't get usage from Cloudflare: ${s.error}`, problem: true };
    return adminView(env, note);
  }

  if (path === "/admin/users" && method === "POST") {
    const form = await request.formData();
    const username = String(form.get("username") || "").trim().toLowerCase();
    const displayName = String(form.get("display_name") || "").trim().slice(0, 200);
    const typed = String(form.get("password") || "").trim();
    const password = typed || generatePassword();
    const problem =
      usernameProblem(username) ||
      passwordProblem(password) ||
      ((await env.DB.prepare("SELECT 1 FROM users WHERE username = ?").bind(username).first()) ? `There's already a friend called ${username}.` : null);
    if (problem) return adminView(env, { text: problem, problem: true }, 400);
    await env.DB.prepare("INSERT INTO users (username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?)")
      .bind(username, displayName, await hashPassword(password), now())
      .run();
    return adminView(env, { text: `added ${username}.`, password });
  }

  // The front page's photos of Kyle MacLachlan. admin.js sends the add form as JSON-wanting fetch.
  if (path === "/admin/kyle" && method === "POST") {
    const note = await addKylePhoto(request, env);
    if ((request.headers.get("accept") || "").includes("application/json")) return json(note.problem ? { error: note.text } : { ok: true }, note.problem ? 400 : 200);
    return adminView(env, note, note.problem ? 400 : 200);
  }
  const km = path.match(/^\/admin\/kyle\/(\d+)\/delete$/);
  if (km && method === "POST") {
    const note = await removeKylePhoto(env, Number(km[1]));
    return adminView(env, note, note.problem ? 400 : 200);
  }

  const sm = path.match(/^\/admin\/signups\/(\d+)\/(accept|deny)$/);
  if (sm && method === "POST") {
    const form = await request.formData();
    const note = sm[2] === "accept" ? await acceptSignup(env, Number(sm[1]), form.get("username")) : await denySignup(env, Number(sm[1]));
    return adminView(env, note, note.problem ? 400 : 200);
  }

  const m = path.match(/^\/admin\/users\/(\d+)\/(password|disabled|domain)$/);
  if (m && method === "POST") {
    const user = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(Number(m[1])).first();
    if (!user) return redirect("/admin");
    const form = await request.formData();
    if (m[2] === "domain") {
      const [d, problem] = cleanDomain({ domain: form.get("domain"), cost: form.get("cost"), since: form.get("since") });
      const [email, badEmail] = cleanEmails(form.get("email"));
      if (problem || badEmail) return adminView(env, { text: problem || badEmail, problem: true }, 400);
      await env.DB.prepare("UPDATE users SET domain = ?, domain_cost_cents = ?, domain_since = ?, email = ?, preferred_name = ? WHERE id = ?")
        .bind(d.domain, d.cents, d.since, email, oneLineName(form.get("preferred_name")), user.id)
        .run();
      const address = d.domain ? ` their address is ${friendAddress(env, user)}${email ? `, answering ${email}` : ""}.` : "";
      return adminView(env, { text: (d.domain ? `${user.username}'s domain is ${d.domain}.` : `removed ${user.username}'s domain.`) + address });
    }
    if (m[2] === "password") {
      const typed = String(form.get("password") || "").trim();
      const password = typed || generatePassword();
      const problem = passwordProblem(password);
      if (problem) return adminView(env, { text: problem, problem: true }, 400);
      // A new password also unlocks the account.
      await env.DB.prepare("UPDATE users SET password_hash = ?, failed_logins = 0, locked_at = NULL WHERE id = ?").bind(await hashPassword(password), user.id).run();
      await endAllSessions(env, user.id);
      await revokeAllAgentKeys(env, user.id);
      return adminView(env, {
        text: `new password for ${user.username}.${user.locked_at ? " their account is unlocked." : ""} they've been logged out everywhere, and their agent keys are revoked.`,
        password,
      });
    }
    const disabled = form.get("disabled") === "1" ? 1 : 0;
    await env.DB.prepare("UPDATE users SET disabled = ? WHERE id = ?").bind(disabled, user.id).run();
    if (disabled) await endAllSessions(env, user.id);
    return adminView(env, {
      text: disabled
        ? `${user.username} is disabled. they can't log in, and their posts and feeds are hidden. their files stay on the CDN.`
        : `${user.username} is back on.`,
    });
  }
  return redirect("/admin");
}

// Renders the admin dashboard: billing for the whole app, locked accounts, everyone, R2 usage.
async function adminView(env, note = null, status = 200) {
  const users = await listUsers(env);
  const billing = appBilling(users.map(u => u.report));
  return html(
    adminPage({ users, billing, usage: await accountUsage(env), signups: await pendingSignups(env), cdnBase: cdnBase(env), kyle: await kylePhotos(env), edits: await recentEdits(env) }, note),
    status
  );
}

// The latest emails to friends' addresses, for /admin.
async function recentEdits(env) {
  const { results } = await env.DB.prepare(
    `SELECT j.id, j.user_id, j.created_at, j.finished_at, j.from_addr, j.subject, j.body, j.message_id, j.refs, j.reply_message_id,
            j.status, j.reason, j.reply, j.cost_usd, j.billed_usd, u.username
     FROM edit_jobs j JOIN users u ON u.id = j.user_id ORDER BY j.id DESC LIMIT 200`
  ).all();
  return groupThreads(results).slice(0, 50);
}

async function listUsers(env) {
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.disabled, u.created_at, u.domain, u.domain_cost_cents, u.domain_since, u.email, u.preferred_name,
       u.failed_logins, u.locked_at,
       (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id AND p.published = 1) AS published,
       (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id AND p.published = 0) AS drafts,
       (SELECT COUNT(*) FROM files f WHERE f.user_id = u.id AND f.deleted_at IS NULL) AS files,
       (SELECT COALESCE(SUM(size), 0) FROM files f WHERE f.user_id = u.id AND f.deleted_at IS NULL) AS bytes
     FROM users u ORDER BY u.username`
  ).all();
  // All-time cost per friend, for the admin table.
  const data = await loadCostData(env);
  const measured = await measuredByMonth(env.DB, env.BLOG_BUCKET);
  const now = Date.now();
  for (const u of results) {
    u.report = reportFor(u, data, { otherGB: Number(env.OTHER_STORAGE_GB) || 0, measured, now });
    u.cost = u.report.allTime;
  }
  return results;
}

// The whole Cloudflare account's R2, month by month, for /admin.
async function accountUsage(env) {
  const now = Date.now();
  const data = await loadCostData(env);
  const measured = await measuredByMonth(env.DB, env.BLOG_BUCKET);
  const firsts = [...data.items.map(i => i.from), ...Object.keys(measured).map(m => Date.parse(`${m}-01T00:00:00Z`))].filter(Boolean);
  const report = costReport({
    mine: [],
    everyone: data.items,
    myUploads: [],
    allUploads: data.uploads.map(u => u.at),
    measured,
    otherGB: Number(env.OTHER_STORAGE_GB) || 0,
    start: firsts.length ? Math.min(...firsts) : now,
    now,
  });
  // What each bucket holds, from the latest full day Cloudflare measured (today's is still filling in).
  const { results: buckets } = await env.DB.prepare(
    `SELECT bucket, stored_bytes, date FROM r2_usage_daily r
     WHERE bucket != '' AND date = (SELECT MAX(date) FROM r2_usage_daily x WHERE x.bucket = r.bucket AND x.date < ?)
     ORDER BY stored_bytes DESC`
  )
    .bind(new Date(now).toISOString().slice(0, 10))
    .all();
  return {
    months: report.months.map(m => ({ month: m.month, partial: m.partial, source: m.source, ...m.account })),
    sync: await syncStatus(env.DB),
    buckets: buckets.map(b => ({ ...b, thisSite: b.bucket === env.BLOG_BUCKET })),
  };
}

// ---- dashboard API ----

async function api(path, method, request, env, user, url) {
  const base = cdnBase(env);

  if (path === "/api/me" && method === "GET") {
    return json({
      username: user.username,
      display_name: user.display_name,
      site_url: user.site_url,
      post_url_pattern: user.post_url_pattern,
      preferred_name: user.preferred_name,
      fields: parseJson(user.fields_json, []),
      look: user.look_json ? parseJson(user.look_json, null) : null,
      cdn: `${base}/${user.username}/`,
      // The preview site's address if it's on; its name (or the one it's offered); what follows the name.
      preview: previewUrl(env, user.preview_host),
      subdomain: subdomainUrl(env, user),
      previewName: user.preview_host || suggestedPreviewName(user),
      previewDomain: previewDomain(env),
      feeds: { rss: `${siteOrigin(env, url)}/${user.username}/feed.xml`, json: `${siteOrigin(env, url)}/${user.username}/feed.json` },
    });
  }
  if (path === "/api/me" && method === "PUT") {
    const [s, problem] = cleanSettings(await readJson(request));
    if (problem) return json({ error: problem }, 400);
    await env.DB.prepare("UPDATE users SET display_name = ?, site_url = ?, post_url_pattern = ?, preferred_name = COALESCE(?, preferred_name) WHERE id = ?")
      .bind(s.display_name, s.site_url, s.post_url_pattern, s.preferred_name, user.id)
      .run();
    return json({ ok: true, ...s, preferred_name: s.preferred_name ?? user.preferred_name });
  }
  // The preview site at <name>.kylemaclachlanphotography.org. { "on": true, "name": "maya" } turns it
  // on or changes its address (without "name", it keeps its address or takes the offered one);
  // { "on": false } turns it off.
  if (path === "/api/preview" && method === "PUT") {
    const body = (await readJson(request)) || {};
    let name = null;
    if (body.on) {
      const [clean, bad] = cleanPreviewName(env, body.name ?? (user.preview_host || suggestedPreviewName(user)));
      if (bad) return json({ error: bad }, 400);
      const problem = await previewProblem(env, user.id, clean);
      if (problem) return json({ error: problem }, 400);
      name = clean;
    }
    try {
      await env.DB.prepare("UPDATE users SET preview_host = ? WHERE id = ?").bind(name, user.id).run();
    } catch (err) {
      if (/UNIQUE/i.test(String(err))) return json({ error: "Another blog just took that address. Try a different one." }, 400);
      throw err;
    }
    return json({
      preview: previewUrl(env, name),
      subdomain: subdomainUrl(env, { ...user, preview_host: name }),
      previewName: name || suggestedPreviewName(user),
      previewDomain: previewDomain(env),
    });
  }
  // What this blog costs, by month and all time.
  if (path === "/api/usage" && method === "GET") {
    const now = Date.now();
    const data = await loadCostData(env);
    const measured = await measuredByMonth(env.DB, env.BLOG_BUCKET);
    const report = reportFor(user, data, { otherGB: Number(env.OTHER_STORAGE_GB) || 0, measured, now });
    const sync = await syncStatus(env.DB);
    return json({
      ...report,
      stored: storedNow(data, user.id),
      measuredThrough: sync.through,
      months: report.months.map(({ account, ...m }) => m), // the account-wide numbers are for /admin
      rates: RATES,
      hostName: env.HOST_NAME || "Reaction Future Institute",
      domain: user.domain
        ? { name: user.domain, yearly: user.domain_cost_cents / 100, since: user.domain_since, renews: nextRenewal(user.domain_since, now) }
        : null,
    });
  }

  // The blog's look from the style tab, and other blogs' looks to start from.
  if (path === "/api/look" && method === "PUT") {
    const look = cleanLook((await readJson(request))?.look);
    await env.DB.prepare("UPDATE users SET look_json = ? WHERE id = ?").bind(Object.keys(look).length ? JSON.stringify(look) : "", user.id).run();
    return json({ look });
  }
  if (path === "/api/looks" && method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT username, display_name, look_json FROM users WHERE disabled = 0 AND id != ? AND look_json != '' ORDER BY lower(CASE WHEN display_name = '' THEN username ELSE display_name END)"
    )
      .bind(user.id)
      .all();
    return json({ looks: results.map(u => ({ username: u.username, name: u.display_name || u.username, look: cleanLook(parseJson(u.look_json, {})) })) });
  }

  // The blog's own post fields (tags, numbers, text).
  if (path === "/api/fields" && method === "PUT") {
    const body = (await readJson(request)) || {};
    const [defs, problem] = cleanFieldDefs(body.fields, parseJson(user.fields_json, []));
    if (problem) return json({ error: problem }, 400);
    await env.DB.prepare("UPDATE users SET fields_json = ? WHERE id = ?").bind(JSON.stringify(defs), user.id).run();
    return json({ fields: defs });
  }
  // Agent keys (only reachable with the login cookie; see route()).
  if (path === "/api/keys" && method === "GET") {
    const { results } = await env.DB.prepare("SELECT id, label, created_at, last_used_at FROM agent_keys WHERE user_id = ? ORDER BY id DESC").bind(user.id).all();
    return json({ keys: results });
  }
  if (path === "/api/keys" && method === "POST") {
    const body = (await readJson(request)) || {};
    return json({ key: await createAgentKey(env, user.id, body.label) });
  }
  const km = path.match(/^\/api\/keys\/(\d+)$/);
  if (km && method === "DELETE") {
    await env.DB.prepare("DELETE FROM agent_keys WHERE id = ? AND user_id = ?").bind(Number(km[1]), user.id).run();
    return json({ ok: true });
  }
  if (path === "/api/password" && method === "POST") {
    const body = (await readJson(request)) || {};
    if (!(await checkPassword(String(body.current || ""), user.password_hash))) return json({ error: "Your current password isn't right." }, 400);
    const problem = passwordProblem(body.next);
    if (problem) return json({ error: problem }, 400);
    await env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(await hashPassword(String(body.next)), user.id).run();
    // Sign out every other device; keep this one.
    await endAllSessions(env, user.id);
    const headers = new Headers({ "content-type": "application/json" });
    headers.append("set-cookie", await startSession(env, request, user.id));
    return new Response(JSON.stringify({ ok: true }), { headers });
  }

  if (path === "/api/preview" && method === "POST") {
    const body = (await readJson(request)) || {};
    return json({ html: renderMarkdown(String(body.body || "").slice(0, 200000)) });
  }

  // posts
  if (path === "/api/posts" && method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT id, slug, title, date, published, updated_at, fields_json FROM posts WHERE user_id = ? ORDER BY date DESC, id DESC"
    )
      .bind(user.id)
      .all();
    return json({ posts: results.map(({ fields_json, ...p }) => ({ ...p, fields: parseJson(fields_json, {}) })) });
  }
  if (path === "/api/posts" && method === "POST") return savePost(env, user, null, await readJson(request));
  const pm = path.match(/^\/api\/posts\/(\d+)$/);
  if (pm) {
    const post = await env.DB.prepare("SELECT * FROM posts WHERE id = ? AND user_id = ?").bind(Number(pm[1]), user.id).first();
    if (!post) return json({ error: "That post isn't there any more." }, 404);
    if (method === "GET") return json({ post: { ...post, fields: parseJson(post.fields_json, {}) } });
    if (method === "PUT") return savePost(env, user, post, await readJson(request));
    if (method === "DELETE") {
      await env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(post.id).run();
      await env.FILES.delete(postMdKey(user.username, post.slug));
      return json({ ok: true });
    }
  }

  // files
  if (path === "/api/files" && method === "GET") {
    const { results } = await env.DB.prepare("SELECT * FROM files WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC").bind(user.id).all();
    return json({ files: results.map(f => ({ ...f, url: `${base}/${f.key}` })) });
  }
  if (path === "/api/files" && method === "PUT") return upload(request, env, user, url);
  const fm = path.match(/^\/api\/files\/(\d+)$/);
  if (fm && (method === "DELETE" || method === "PUT")) {
    const file = await env.DB.prepare("SELECT * FROM files WHERE id = ? AND user_id = ? AND deleted_at IS NULL").bind(Number(fm[1]), user.id).first();
    if (!file) return json({ error: "That file isn't there any more." }, 404);
    if (method === "PUT") {
      const t = cleanFileText(await readJson(request));
      await env.DB.prepare("UPDATE files SET alt = ?, caption = ? WHERE id = ?").bind(t.alt, t.caption, file.id).run();
      return json({ file: { ...file, ...t, url: `${base}/${file.key}` } });
    }
    await env.FILES.delete(file.key);
    // The row stays, marked deleted, so the cost history still counts the time it was stored.
    // Its name stays taken too, so a cached copy of the old file never shows up under a new one.
    await env.DB.prepare("UPDATE files SET deleted_at = ? WHERE id = ?").bind(now(), file.id).run();
    return json({ ok: true });
  }

  return json({ error: "Not found." }, 404);
}

async function savePost(env, user, existing, input) {
  const [p, problem] = cleanPost(input);
  if (problem) return json({ error: problem }, 400);

  // Find a free address: my-post, my-post-2, ...
  let slug = p.slug;
  for (let n = 2; ; n++) {
    const clash = await env.DB.prepare("SELECT id FROM posts WHERE user_id = ? AND slug = ?").bind(user.id, slug).first();
    if (!clash || (existing && clash.id === existing.id)) break;
    slug = `${p.slug.slice(0, 75)}-${n}`;
  }

  // Fields: only what this blog has set up. Auto-counting numbers fill themselves in on new posts.
  const defs = parseJson(user.fields_json, []);
  const fields = cleanPostFields(defs, input?.fields);
  // New tags typed into an open tag field join that field's list.
  const grown = growChoices(defs, fields);
  if (grown) {
    user.fields_json = JSON.stringify(grown);
    await env.DB.prepare("UPDATE users SET fields_json = ? WHERE id = ?").bind(user.fields_json, user.id).run();
  }
  if (!existing) {
    for (const d of defs) {
      if (d.kind !== "number" || !d.auto || fields[d.key] !== undefined) continue;
      const row = await env.DB.prepare(`SELECT MAX(json_extract(fields_json, '$.${d.key}')) AS n FROM posts WHERE user_id = ?`).bind(user.id).first();
      fields[d.key] = Math.floor(Number(row?.n) || 0) + 1;
    }
  }
  const fieldsJson = JSON.stringify(fields);

  const bodyHtml = renderMarkdown(p.body);
  const t = now();
  let id = existing?.id;
  if (existing) {
    await env.DB.prepare("UPDATE posts SET slug = ?, title = ?, body_md = ?, body_html = ?, date = ?, published = ?, fields_json = ?, updated_at = ? WHERE id = ?")
      .bind(slug, p.title, p.body, bodyHtml, p.date, p.published, fieldsJson, t, id)
      .run();
  } else {
    const r = await env.DB.prepare(
      "INSERT INTO posts (user_id, slug, title, body_md, body_html, date, published, fields_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(user.id, slug, p.title, p.body, bodyHtml, p.date, p.published, fieldsJson, t, t)
      .run();
    id = r.meta.last_row_id;
  }

  // Keep the .md copy on the CDN in step: there when published, gone when not.
  if (existing && (existing.slug !== slug || !p.published)) await env.FILES.delete(postMdKey(user.username, existing.slug));
  if (p.published) {
    await env.FILES.put(postMdKey(user.username, slug), postMarkdownFile({ title: p.title, date: p.date, body_md: p.body }), {
      httpMetadata: { contentType: "text/markdown; charset=utf-8", cacheControl: cacheControlFor("text/markdown") },
    });
  }

  const post = await env.DB.prepare("SELECT * FROM posts WHERE id = ?").bind(id).first();
  return json({ post: { ...post, fields: parseJson(post.fields_json, {}) } });
}

async function upload(request, env, user, url) {
  const [info, problem] = checkUpload(url.searchParams.get("name"), Number(request.headers.get("content-length") || 0));
  if (problem) return json({ error: problem }, 400);
  const data = await request.arrayBuffer();
  if (data.byteLength > 25 * 1024 * 1024) return json({ error: "That file is too big (25 MB at most)." }, 413);
  if (!data.byteLength) return json({ error: "That file was empty." }, 400);
  if (!contentMatches(info.type, data)) return json({ error: "That file doesn't look like the kind of file its name says it is." }, 400);

  // Never overwrite: a file's URL always means the same file, so the CDN can cache it forever.
  const dot = info.name.lastIndexOf(".");
  let name = info.name;
  while (await env.DB.prepare("SELECT 1 FROM files WHERE key = ?").bind(`${user.username}/${name}`).first()) {
    name = `${info.name.slice(0, dot)}-${crypto.randomUUID().slice(0, 4)}${info.name.slice(dot)}`;
  }
  const key = `${user.username}/${name}`;
  await env.FILES.put(key, data, { httpMetadata: { contentType: info.type, cacheControl: cacheControlFor(info.type) } });

  const dim = h => {
    const n = Number(request.headers.get(h));
    return isImage(info.type) && n > 0 && n < 100000 ? Math.round(n) : null;
  };
  const r = await env.DB.prepare(
    "INSERT INTO files (user_id, key, name, content_type, size, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  )
    .bind(user.id, key, name, info.type, data.byteLength, dim("x-width"), dim("x-height"), now())
    .run();
  const file = await env.DB.prepare("SELECT * FROM files WHERE id = ?").bind(r.meta.last_row_id).first();
  return json({ file: { ...file, url: `${cdnBase(env)}/${key}` } });
}

// ---- public JSON and feeds ----

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, OPTIONS",
  "access-control-max-age": "86400",
};

// Embeds can be loaded on every page view of a friend's site, so answers are cached for a minute.
async function cachedPublic(request, ctx, build) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const key = new Request(new URL(request.url).toString(), { method: "GET" });
  if (cache) {
    const hit = await cache.match(key);
    if (hit) return hit;
  }
  const res = await build();
  if (cache && res.status === 200) {
    const put = cache.put(key, res.clone());
    ctx?.waitUntil ? ctx.waitUntil(put) : await put;
  }
  return res;
}

async function publicRoute(username, name, ext, env, url) {
  const headers = { ...CORS, "cache-control": `public, max-age=${PUBLIC_CACHE_SECONDS}`, "x-content-type-options": "nosniff" };
  const notFound = () => json({ error: "Not found." }, 404, { ...CORS, "cache-control": "public, max-age=30" });

  const user = await env.DB.prepare("SELECT * FROM users WHERE username = ? AND disabled = 0").bind(username).first();
  if (!user) return notFound();
  const base = cdnBase(env);
  const opts = { origin: siteOrigin(env, url), cdnBase: base };
  // ?filter=<field>:<value> (repeatable) and ?sort=<field|date> (a leading - for descending).
  const q = listQuery(parseJson(user.fields_json, []), url.searchParams);
  // Posts with a hidden tag stay out of lists and feeds unless the filter asks for that tag.
  const hidden = hiddenClause(q.revealed.map(() => "?"));
  const recent = async (limit, offset = 0) =>
    (
      await env.DB.prepare(`SELECT p.* FROM posts p WHERE p.user_id = ? AND p.published = 1${q.where}${hidden} ORDER BY ${q.order} LIMIT ? OFFSET ?`)
        .bind(user.id, ...q.binds, ...q.revealed, limit, offset)
        .all()
    ).results;

  if (name === "feed" && ext === "xml") {
    return new Response(rssFeed(user, await recent(20), opts), { headers: { ...headers, "content-type": "application/rss+xml; charset=utf-8" } });
  }
  if (ext !== "json") return notFound();
  if (name === "feed") {
    return json(jsonFeed(user, await recent(20), opts), 200, { ...headers, "content-type": "application/feed+json; charset=utf-8" });
  }
  if (name === "posts") {
    // ?brief=1 leaves the post bodies out, for an index of every post (up to 1000 at a time).
    const brief = url.searchParams.get("brief") === "1";
    const limit = Math.min(brief ? MAX_BRIEF : MAX_LIST, Math.max(1, Number(url.searchParams.get("limit")) || 10));
    const offset = Math.min(1e6, Math.max(0, Number(url.searchParams.get("offset")) || 0));
    const posts = (await recent(limit, offset)).map(p => {
      const full = publicPost(user, p, base);
      if (!brief) return full;
      const { html, markdown_url, ...rest } = full;
      return rest;
    });
    return json({ user: publicUser(user, await publishedTags(env, user.id)), posts }, 200, headers);
  }
  const post = await env.DB.prepare("SELECT * FROM posts WHERE user_id = ? AND slug = ? AND published = 1").bind(user.id, name).first();
  if (!post) return notFound();
  return json({ user: publicUser(user, await publishedTags(env, user.id)), post: publicPost(user, post, base) }, 200, headers);
}

// Every tag on a blog's published posts, lowercased (for publicUser).
async function publishedTags(env, userId) {
  const { results } = await env.DB.prepare(
    `SELECT DISTINCT lower(t.value) AS tag FROM posts p, json_each(p.fields_json) f, json_each(f.value) t
     WHERE p.user_id = ? AND p.published = 1 AND f.type = 'array'`
  )
    .bind(userId)
    .all();
  return new Set(results.map(r => r.tag));
}

async function publicImageRoute(username, name, env) {
  const headers = { ...CORS, "cache-control": `public, max-age=${PUBLIC_CACHE_SECONDS}`, "x-content-type-options": "nosniff" };
  const file = await env.DB.prepare(
    "SELECT f.* FROM files f JOIN users u ON u.id = f.user_id WHERE u.username = ? AND u.disabled = 0 AND f.deleted_at IS NULL AND f.key = ?"
  )
    .bind(username, `${username}/${name}`)
    .first();
  if (!file || !isImage(file.content_type)) return json({ error: "Not found." }, 404, { ...CORS, "cache-control": "public, max-age=30" });
  return json({ image: publicImage(file, cdnBase(env), renderInline(file.caption)) }, 200, headers);
}

// ---- local stand-in for the CDN ----

async function localCdn(key, env) {
  const obj = await env.FILES.get(decodeURIComponent(key));
  if (!obj) return new Response("Not found", { status: 404 });
  const headers = new Headers({ "access-control-allow-origin": "*", "x-content-type-options": "nosniff" });
  obj.writeHttpMetadata(headers);
  return new Response(obj.body, { headers });
}

