/*
 * brbti.me: a hand-made site for the brb blog, served by the kmp-previews Worker (src/preview.js,
 * SITES). brbtime.kylemaclachlanphotography.org, its first address, redirects there.
 *   /                          four words: art & design, blogs, poems, short stories
 *   /blog, /short-stories, /art-and-design
 *                              the section's newest piece, with every piece of it in a side list,
 *                              newest first
 *   /blog/<slug> (etc.)        one piece, with the same side list
 *   /poems                     a cloud of every published poem's Emotion tags, coloured as a colour
 *                              wheel around its centre
 *   /poems/<tag>, /poems/<tag>/<slug>
 *                              the same for the poems with that tag
 *   /<slug>                    goes to the piece's address above (or shows it, if it has none)
 *   /favicon.jpg               the site's icon (brbtime-icon.js)
 *   /rock.webp                 the rock the quiz popup is on (brbtime-rock.js)
 *   /og.jpg                    the link preview image (brbtime-og.js); pages showing a piece are
 *                              captioned with its title and opening, others "BRB TIME"
 *   /quiz                      the quiz (brbtime-quiz.js), or once taken, a thank-you that never
 *                              says the score or which answers were right. Posting it saves the
 *                              score (D1 brb_quiz) and the brb_quiz cookie remembers it
 *   /quiz/skip                 "I don't want to" without JavaScript: back where they were, where the
 *                              rock is thrown in again. There's no opting out
 *   /quiz/reset                forgets the visitor's quiz result and skip, then back where they
 *                              were: a dev tool, linked from "Yellow Submarine" in the poem Strange
 * Every page but the front has the page's tag or section at the top, with an arrow back up a level,
 * so the whole site can be got around by clicking. One piece shows at a time, in a centred column;
 * it has its number in its section (oldest is 1), its title and its date (12/3/26), then the writing.
 * Every page asks a visitor to take the quiz until they have. Their rank (1 if they haven't) is the
 * quiz tier they see: a post tagged with quiz tiers shows only to those ranks, and a poem with none
 * shows to no one. Other hidden tags don't apply here. Pages differ by visitor, so they're private.
 * Fonts: Figtree and Newsreader, free stand-ins for Articulat and Richmond Text.
 */

import { escapeHtml as e, cookie, redirect, now } from "../util.js";
import { excerpt } from "../markdown.js";
import { ICON_JPEG } from "./brbtime-icon.js";
import { OG_JPEG } from "./brbtime-og.js";
import { ROCK_WEBP, ROCK_SIZE } from "./brbtime-rock.js";
import { QUESTIONS, grade, rankFor } from "./brbtime-quiz.js";

export const BRBTIME = { username: "brb", title: "brbtime" };
const ORIGIN = "https://brbti.me";
const OG_TITLE = "BRB TIME";

// The front page's words, placed as in the design (a 1200×1200 square): x and y are the left edge
// and baseline, w the word's width.
const BLOG_W = 457; // "blog" with the same letter spacing "blogs" had
export const SECTIONS = [
  { path: "art-and-design", name: "art & design", type: "Art & design", color: "#6554b8", x: 320, y: 305, size: 96, w: 551 },
  { path: "blog", name: "blog", type: "Blog", color: "#f7b01e", x: 79, y: 492, size: 218, w: BLOG_W },
  { path: "poems", name: "poems", type: "Poem", color: "#bf0a13", x: 477, y: 683, size: 200, w: 616 },
  { path: "short-stories", name: "short stories", type: "Short story", color: "#00a0aa", x: 170, y: 833, size: 125, w: 737 },
];
const CLOUD = "poems";
const CLOUD_FIELD = "emotion";
// The field whose tags are the quiz ranks that may see a post.
const QUIZ_FIELD = "quiz_tier";
const QUIZ_COOKIE = "brb_quiz";
// Once "I don't want to" closed the popup for good; now it's ignored, and only cleared.
const SKIP_COOKIE = "brb_skip";
const QUIZ_PER_IP_PER_DAY = 20;
const ICONS = new Set(["favicon.jpg", "favicon.ico", "apple-touch-icon.png"]);
const enc = encodeURIComponent;

export async function brbtimeSite(env, url, { request } = {}) {
  request ??= new Request(url);
  const raw = url.pathname.split("/").filter(Boolean);
  let path;
  try {
    path = raw.map(decodeURIComponent);
  } catch {
    return null;
  }
  if (!path.length) return home((await quizResult(env, request)) ? null : "/");
  if (path.length === 1 && ICONS.has(path[0])) return image(ICON_JPEG);
  if (path.length === 1 && path[0] === "og.jpg") return image(OG_JPEG);
  if (path.length === 1 && path[0] === "rock.webp") return image(ROCK_WEBP, "image/webp");
  if (path[0] === "blogs") return Response.redirect(new URL(["", "blog", ...raw.slice(1)].join("/"), url).toString(), 301);
  if (path[0] === "quiz") {
    if (path.length === 1) return request.method === "POST" ? takeQuiz(env, url, request) : quizPage(env, request);
    if (path.length === 2 && path[1] === "skip") return skip(url);
    if (path.length === 2 && path[1] === "reset") return reset(env, url, request);
    return null;
  }
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  if (path.length > 3) return null;

  const done = await quizResult(env, request);
  const rank = String(done?.rank ?? 1);
  const ask = done ? null : url.pathname;
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.slug, p.title, p.date, p.body_md, p.body_html, p.fields_json FROM posts p JOIN users u ON u.id = p.user_id
     WHERE u.username = ? AND u.disabled = 0 AND p.published = 1 ORDER BY p.date, p.id`
  ).bind(BRBTIME.username).all();
  const posts = results
    .map(p => ({ ...p, fields: parseFields(p.fields_json) }))
    .filter(p => (tagsOf(p, QUIZ_FIELD).length ? hasTag(p, QUIZ_FIELD, rank) : !hasTag(p, "type", "Poem")));
  const bySection = new Map(SECTIONS.map(s => [s, posts.filter(p => hasTag(p, "type", s.type))]));
  const sectionOf = p => SECTIONS.find(s => bySection.get(s).some(q => q.id === p.id));
  const numbered = (s, list) => list.map(p => ({ ...p, n: s ? bySection.get(s).findIndex(q => q.id === p.id) + 1 : "" }));
  // A piece's own address: under its section, and for poems under their first tag.
  const ownHref = p => {
    const s = sectionOf(p);
    if (!s) return null;
    if (s.path !== CLOUD) return `/${s.path}/${enc(p.slug)}`;
    const tag = tagsOf(p, CLOUD_FIELD)[0];
    return tag ? `${tagHref(tag)}/${enc(p.slug)}` : null;
  };
  // A list read one piece at a time, newest first: the newest, or the one `slug` names.
  const read = (title, top, section, list, base, slug) => {
    const all = numbered(section, list).reverse();
    const cur = slug === undefined ? all[0] : all.find(p => p.slug === slug);
    if (slug !== undefined && !cur) return null;
    return reader(cur && slug !== undefined ? cur.title : title, top, all, cur, p => `${base}/${enc(p.slug)}`, ask, url.pathname);
  };

  const section = SECTIONS.find(s => s.path === path[0]);
  if (section?.path === CLOUD) {
    if (path.length === 1) return cloud(section, bar(section.name, "/", section.color), bySection.get(section), ask);
    const tag = path[1].toLowerCase();
    const list = bySection.get(section).filter(p => hasTag(p, CLOUD_FIELD, tag));
    if (!list.length) return null;
    const name = tagsOf(list[0], CLOUD_FIELD).find(t => t.toLowerCase() === tag);
    return read(`${name} — ${section.name}`, bar(name, `/${CLOUD}`, section.color), section, list, tagHref(name), path[2]);
  }
  if (section) {
    if (path.length > 2) return null;
    return read(section.name, bar(section.name, "/", section.color), section, bySection.get(section), `/${section.path}`, path[1]);
  }
  if (path.length === 1) {
    const post = posts.find(p => p.slug === path[0]);
    if (!post) return null;
    const to = ownHref(post);
    if (to) return Response.redirect(new URL(to, url).toString(), 301);
    const s = sectionOf(post);
    const [one] = numbered(s, [post]);
    return reader(post.title, s ? bar(s.name, `/${s.path}`, s.color) : bar(BRBTIME.title, "/"), [one], one, () => "", ask, url.pathname);
  }
  return null;
}

function image(base64, type = "image/jpeg") {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  return new Response(bytes, { headers: { "content-type": type, "cache-control": "public, max-age=86400" } });
}

function parseFields(json) {
  try {
    const v = JSON.parse(json || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}
const tagsOf = (p, key) => (Array.isArray(p.fields[key]) ? p.fields[key].map(String) : []);
const hasTag = (p, key, tag) => tagsOf(p, key).some(t => t.toLowerCase() === tag.toLowerCase());

// "2026-12-03" -> "12/3/26"
export function shortDate(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date || "");
  return m ? `${Number(m[2])}/${Number(m[3])}/${m[1].slice(2)}` : "";
}

// A steady number from a string, so the cloud looks the same on every visit.
function hash(s) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return (h >>> 0) / 4294967296;
}

const tagHref = tag => `/${CLOUD}/${enc(tag.toLowerCase())}`;

function home(ask) {
  const words = SECTIONS.map(
    s =>
      // The box behind the word catches the pointer between its letters too, so hovering doesn't flicker.
      `<a href="/${s.path}"><rect x="${s.x}" y="${s.y - Math.round(s.size * 0.72)}" width="${s.w}" height="${Math.round(s.size * 0.92)}" fill="none" pointer-events="all"/><text x="${s.x}" y="${s.y}" font-size="${s.size}" textLength="${s.w}" lengthAdjust="spacing" style="--c:${s.color}">${e(s.name)}</text></a>`
  ).join("\n");
  return shell(
    BRBTIME.title,
    `<main class="home"><svg viewBox="0 0 1200 1200" role="img" aria-label="${e(BRBTIME.title)}">
${words}
</svg></main>`,
    undefined,
    ask
  );
}

// The top of every page but the front: an arrow back up a level, and what the page is.
function bar(label, back, color) {
  return `<header class="top"${color ? ` style="color:${color}"` : ""}><a class="back" href="${e(back)}" aria-label="back"><svg viewBox="0 0 66 67" aria-hidden="true"><path d="M60 61 6 7M6 7l26 1M6 7l1 26"/></svg></a><h1>${e(label)}</h1></header>`;
}

function cloud(section, top, poems, ask) {
  const counts = new Map();
  for (const p of poems) {
    for (const t of tagsOf(p, CLOUD_FIELD)) {
      const k = t.toLowerCase();
      const c = counts.get(k) || { tag: t, n: 0 };
      c.n++;
      counts.set(k, c);
    }
  }
  const tags = [...counts.values()].sort((a, b) => hash(a.tag) - hash(b.tag));
  const max = Math.max(1, ...tags.map(t => t.n));
  const words = tags
    .map(({ tag, n }) => {
      const h = hash(tag + "~");
      const weight = max > 1 ? 0.6 * ((n - 1) / (max - 1)) + 0.4 * h : h;
      return `<a href="${tagHref(tag)}" style="font-size:${(1 + weight * 1.8).toFixed(2)}em">${e(tag)}</a>`;
    })
    .join("\n");
  return shell(
    `${section.name} — ${BRBTIME.title}`,
    `${top}
<main class="cloud">${words || `<p class="empty">nothing here yet.</p>`}</main>`,
    undefined,
    ask
  );
}

// One piece in the column, and beside it (above it on narrow screens) every piece of its list,
// when there's more than one, with the one showing marked.
function reader(title, top, list, cur, href, ask, here = "/") {
  const toc =
    list.length > 1
      ? `<nav class="toc" aria-label="contents"><ol>${list
          .map(p => `<li><a href="${e(href(p))}"${p.id === cur.id ? ' aria-current="page"' : ""}><span class="tn">${p.n}</span>${e(p.title)}</a></li>`)
          .join("")}</ol></nav>`
      : "";
  const body = cur
    ? `<article class="piece">
<header><span class="n">${cur.n}</span><h2>${e(cur.title)}</h2><time datetime="${e(cur.date)}">${shortDate(cur.date)}</time></header>
<div class="body">${withResetLink(cur, here)}</div>
</article>`
    : `<p class="empty">nothing here yet.</p>`;
  const og = cur ? { title: cur.title, description: excerpt(cur.body_md) } : undefined;
  return shell(`${title} — ${BRBTIME.title}`, `${top}\n<div class="reader">${toc}<main class="col">${body}</main></div>`, og, ask);
}

// ---- the quiz ----

const secure = url => (url.protocol === "https:" ? "; Secure" : "");
const YEARS_10 = 60 * 60 * 24 * 3650;

// The visitor's saved result, or null if they haven't taken the quiz.
async function quizResult(env, request) {
  const token = cookie(request, QUIZ_COOKIE);
  if (!/^[a-f0-9]{32}$/.test(token)) return null;
  const row = await env.DB.prepare("SELECT score FROM brb_quiz WHERE token = ?").bind(token).first();
  return row ? { score: row.score, rank: rankFor(row.score) } : null;
}

// Where ?back= says to return to, if it's a page on this site.
function backTo(url) {
  const back = url.searchParams.get("back") || "/";
  return new URL(back.startsWith("/") && !back.startsWith("//") ? back : "/", url).toString();
}

// "I don't want to", when the page's script didn't catch it: back to the page they came from,
// where the rock is thrown in again. An old skip cookie is cleared on the way.
function skip(url) {
  return redirect(backTo(url), `${SKIP_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure(url)}`);
}

// The dev tool: the visitor's result is deleted and both cookies cleared, as if they'd never come.
async function reset(env, url, request) {
  const token = cookie(request, QUIZ_COOKIE);
  if (/^[a-f0-9]{32}$/.test(token)) await env.DB.prepare("DELETE FROM brb_quiz WHERE token = ?").bind(token).run();
  return redirect(backTo(url), [
    `${QUIZ_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure(url)}`,
    `${SKIP_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure(url)}`,
  ]);
}

// The words in a piece that link to the dev tool: in the poem Strange, "Yellow Submarine".
const RESET_LINKS = { strange: "<em>Yellow Submarine</em>" };
function withResetLink(piece, here) {
  const words = RESET_LINKS[piece.slug];
  if (!words || !piece.body_html.includes(words)) return piece.body_html;
  return piece.body_html.replace(words, `<a class="reset" href="/quiz/reset?back=${e(enc(here))}">${words}</a>`);
}

async function quizPage(env, request) {
  const done = await quizResult(env, request);
  // Taken: thanks, and nothing about how they did.
  if (done) {
    return shell(
      `quiz — ${BRBTIME.title}`,
      `${bar("quiz", "/")}
<main class="col quiz result"><p class="thanks">thanks for taking the quiz</p><div class="choices"><a class="yes" href="/">back to brb time</a></div></main>`
    );
  }
  const items = QUESTIONS.map((q, i) => {
    const name = `q${i + 1}`;
    const n = i + 1;
    let field;
    if (q.kind === "text") {
      field = `<input type="text" name="${name}" aria-labelledby="${name}-t" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="200" required>`;
    } else if (q.kind === "rank") {
      field = `<ol class="rank-list">${q.start
        .map(
          j =>
            `<li><input type="hidden" name="${name}" value="${j}"><span>${e(q.options[j])}</span><button type="button" class="up" aria-label="move up">↑</button><button type="button" class="down" aria-label="move down">↓</button></li>`
        )
        .join("")}</ol>`;
    } else {
      const type = q.kind === "many" ? "checkbox" : "radio";
      const req = q.kind === "one" ? " required" : "";
      field = q.options
        .map((o, j) => `<label><input type="${type}" name="${name}" value="${j}"${j === 0 ? req : ""}> ${e(o)}</label>`)
        .join("");
    }
    return `<fieldset><legend id="${name}-t"><span class="qn">${n}</span>${e(q.text)}</legend>${field}</fieldset>`;
  }).join("\n");
  return shell(
    `quiz — ${BRBTIME.title}`,
    `${bar("quiz", "/")}
<main class="col quiz"><form method="post" action="/quiz">
${items}
<button type="submit" class="submit">submit</button>
</form></main>
<script>
document.querySelectorAll(".rank-list").forEach(ol => ol.addEventListener("click", ev => {
  const b = ev.target.closest("button"); if (!b) return;
  const li = b.closest("li");
  if (b.classList.contains("up") && li.previousElementSibling) li.parentNode.insertBefore(li, li.previousElementSibling);
  if (b.classList.contains("down") && li.nextElementSibling) li.parentNode.insertBefore(li.nextElementSibling, li);
  b.focus();
}));
</script>`
  );
}

async function takeQuiz(env, url, request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) return new Response("forbidden", { status: 403 });
  // One try: anyone who already has a result just sees it.
  if (await quizResult(env, request)) return redirect(new URL("/quiz", url).toString());
  const ip = request.headers.get("cf-connecting-ip") || "";
  const since = new Date(Date.now() - 864e5).toISOString();
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM brb_quiz WHERE ip = ? AND created_at > ?").bind(ip, since).first();
  if (n >= QUIZ_PER_IP_PER_DAY) return new Response("too many tries today", { status: 429, headers: { "content-type": "text/plain; charset=utf-8" } });
  let form;
  try {
    form = await request.formData();
  } catch {
    return new Response("bad request", { status: 400 });
  }
  const { score, answers } = grade(form);
  const token = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
  await env.DB.prepare("INSERT INTO brb_quiz (token, score, answers_json, ip, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(token, score, JSON.stringify(answers), ip, now())
    .run();
  return redirect(new URL("/quiz", url).toString(), `${QUIZ_COOKIE}=${token}; Path=/; Max-Age=${YEARS_10}; HttpOnly; SameSite=Lax${secure(url)}`);
}

// Every page asks a visitor who hasn't taken the quiz to take it, written on a rock thrown in from
// a random side. The page behind stays visible but can't be clicked. "I don't want to" rolls the
// rock off the screen one way and straight back in from another, so the only way out is "Yes".
// `ask` is that page's path, or null.
function askDialog(ask, side = Math.random() < 0.5 ? -1 : 1) {
  if (!ask) return "";
  return `<dialog class="ask" open aria-labelledby="ask-t" style="--from:${side}">
<img class="rock" src="/rock.webp" width="${ROCK_SIZE[0]}" height="${ROCK_SIZE[1]}" alt="">
<p id="ask-t">Take the quiz</p>
<div class="choices"><a class="yes" href="/quiz">Yes</a><a class="no" href="/quiz/skip?back=${e(enc(ask))}">I don’t want to</a></div>
</dialog>
<script>
(() => {
  const d = document.querySelector("dialog.ask");
  d.close(); d.showModal();
  d.addEventListener("cancel", ev => ev.preventDefault());
  // Right, left, down, up. Off the screen is half of it plus a bit more than half the rock.
  const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const off = ([x, y]) => "translate(" + (x ? "calc(" + x + " * (50vw + 60%))" : "0") + ", " + (y ? "calc(" + y + " * (50vh + 60%))" : "0") + ")";
  // Rolling: a turn and a half each way, clockwise when heading right or down.
  const spin = ([x, y]) => " rotate(" + (x || y) * 540 + "deg)";
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let rolling = false;
  d.querySelector(".no").addEventListener("click", async ev => {
    ev.preventDefault();
    if (rolling) return;
    rolling = true;
    d.classList.add("rolling");
    const out = sides[Math.floor(Math.random() * 4)];
    const others = sides.filter(s => s !== out);
    const back = others[Math.floor(Math.random() * 3)];
    const [bx, by] = back;
    const tilt = bx || by;
    const leave = still.matches
      ? d.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: "forwards" })
      : d.animate([{ transform: "none" }, { transform: off(out) + spin(out) }], { duration: 800, easing: "cubic-bezier(0.5, 0, 0.9, 0.55)", fill: "forwards" });
    await leave.finished;
    await new Promise(r => setTimeout(r, 450));
    const come = still.matches
      ? d.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 })
      : d.animate(
          [
            { transform: off(back) + spin(back), easing: "cubic-bezier(0.2, 0.65, 0.3, 1)" },
            { transform: "rotate(" + tilt * -8 + "deg) scale(1.06)", offset: 0.75 },
            { transform: "rotate(" + tilt * 4 + "deg) scale(0.96)", offset: 0.87 },
            { transform: "rotate(" + tilt * -1.5 + "deg) scale(1.01)", offset: 0.94 },
            { transform: "none" },
          ],
          { duration: 950 }
        );
    leave.cancel();
    await come.finished;
    d.classList.remove("rolling");
    rolling = false;
  });
})();
</script>`;
}

// Link previews show the piece on the page, when there is one, and otherwise the site's name.
function shell(title, content, og = { title: OG_TITLE }, ask = null) {
  const description = og.description
    ? `\n<meta name="description" content="${e(og.description)}">\n<meta property="og:description" content="${e(og.description)}">\n<meta name="twitter:description" content="${e(og.description)}">`
    : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(title)}</title>
<meta property="og:type" content="website">
<meta property="og:site_name" content="${OG_TITLE}">
<meta property="og:title" content="${e(og.title)}">${description}
<meta property="og:image" content="${ORIGIN}/og.jpg">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1384">
<meta property="og:image:height" content="1522">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${e(og.title)}">
<meta name="twitter:image" content="${ORIGIN}/og.jpg">
<link rel="icon" href="/favicon.jpg" type="image/jpeg">
<link rel="apple-touch-icon" href="/favicon.jpg">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Figtree:wght@300;400;700&family=Newsreader:ital,opsz,wght@0,6..72,400;1,6..72,400&display=swap">
<style>
  :root {
    --sans: "Figtree", "Helvetica Neue", Arial, sans-serif; --serif: "Newsreader", Georgia, serif; --pad: max(16px, 3.55vw);
    --col: max(52.15vw, min(100vw - 32px, 640px));
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: #fff; color: #000; }
  body { font-family: var(--serif); }
  a { color: inherit; text-decoration: none; }
  ::selection { background: #000; color: #fff; }

  .home { display: grid; place-items: center; min-height: 100svh; }
  .home svg { display: block; width: min(100vw, 100svh); height: min(100vw, 100svh); font-family: var(--sans); font-weight: 700; }
  .home text { fill: var(--c); }
  .home a:hover text, .home a:focus-visible text { fill: color-mix(in srgb, var(--c) 70%, #000); }

  .top { display: flex; align-items: center; gap: 0.9em; padding: max(12px, 1.43vw) var(--pad) 0 max(16px, 8.3vw); color: #538d4e; font: 400 max(30px, 3.86vw)/1 var(--sans); }
  .top h1 { margin: 0; font: inherit; overflow-wrap: anywhere; }
  .back { flex: none; display: block; width: 1.22em; height: 1.24em; }
  .back svg { display: block; width: 100%; height: 100%; fill: none; stroke: currentColor; stroke-width: 6; stroke-linecap: round; stroke-linejoin: round; }
  .back:hover, .back:focus-visible { opacity: 0.7; }

  .cloud {
    display: flex; flex-wrap: wrap; justify-content: center; align-items: baseline; gap: 0.15em 0.35em;
    max-width: 1400px; margin: 0 auto; padding: var(--pad);
    font: 700 max(16px, 1.9vw)/1 var(--sans); letter-spacing: -0.03em;
    /* A colour wheel around the cloud's centre, showing through the letters. */
    background: conic-gradient(in oklch, #bf0a13, #00a0aa, #f7b01e, #6554b8, #f16924, #bf0a13);
    -webkit-background-clip: text; background-clip: text; color: transparent;
  }
  .cloud a:hover, .cloud a:focus-visible { opacity: 0.55; }
  .cloud .empty { color: #000; }

  /* The column is fig. 2's slide scaled down: every size is a share of its width. */
  .col { width: var(--col); margin: 0 auto; padding: max(36px, 5.76vw) 0 max(40px, 6.4vw); container-type: inline-size; }
  .toc { width: var(--col); margin: 0 auto; padding-top: max(24px, 3vw); font: 400 max(15px, 1.15vw)/1.3 var(--sans); }
  .toc ol { list-style: none; margin: 0; padding: 0; }
  .toc li + li { margin-top: 0.45em; }
  .toc a { display: grid; grid-template-columns: 1.8em 1fr; }
  .toc a:hover { text-decoration: underline; }
  .toc a[aria-current] { font-weight: 700; }
  @media (min-width: 1040px) {
    .reader { display: grid; grid-template-columns: minmax(0, 1fr) min(var(--col), 100%) minmax(0, 1fr); }
    .reader .col { grid-column: 2; grid-row: 1; width: auto; margin: 0; }
    .toc {
      grid-column: 1; grid-row: 1; align-self: start; position: sticky; top: 0; width: auto; margin: 0;
      max-height: 100svh; overflow-y: auto; padding: max(36px, 5.76vw) 2.5vw 24px max(16px, 8.3vw);
    }
  }
  .piece header {
    display: grid; grid-template-columns: minmax(max-content, 1fr) minmax(0, auto) minmax(max-content, 1fr);
    column-gap: 1em; align-items: baseline;
    font: 700 max(20px, 3.82cqw)/1.1 var(--sans); letter-spacing: -0.01em;
  }
  .piece h2 { margin: 0; font: inherit; text-align: center; overflow-wrap: anywhere; }
  .piece time { text-align: right; }
  .body { margin-top: max(24px, 6.78cqw); font-size: max(17px, 2.906cqw); line-height: 1.2; overflow-wrap: break-word; }
  .body > :first-child { margin-top: 0; }
  .body > :last-child { margin-bottom: 0; }
  .body p { margin: 0 0 1.2em; }
  .body a { text-decoration: underline; }
  .body a.reset { text-decoration: none; }
  .body img { display: block; max-width: 100%; height: auto; }
  .empty { margin: 0; font-size: max(17px, 2.906cqw); }

  .ask {
    position: fixed; width: min(96vw, 620px); aspect-ratio: ${ROCK_SIZE[0]} / ${ROCK_SIZE[1]}; padding: 0 12%; border: 0; background: transparent; color: #000; overflow: visible;
    flex-direction: column; justify-content: center; align-items: center;
    font: 700 max(26px, 2.4vw)/1.15 var(--sans); text-align: center;
    animation: throw 0.85s cubic-bezier(0.2, 0.65, 0.3, 1) both;
  }
  .ask[open] { display: flex; }
  .ask::backdrop { background: transparent; }
  .ask .rock { position: absolute; inset: 0; width: 100%; height: 100%; z-index: -1; pointer-events: none; user-select: none; }
  .ask p { margin: 0 0 18px; color: #fff; font-size: max(38px, 3.6vw); font-weight: 300; }
  /* Thrown from off one side of the screen, spinning and growing as it comes at you, then a thud. */
  @keyframes throw {
    0% { transform: translate(calc(var(--from) * 115vw), -25vh) rotate(calc(var(--from) * 900deg)) scale(0.2); }
    72% { transform: translate(0, 0) rotate(calc(var(--from) * -8deg)) scale(1.14); }
    84% { transform: rotate(calc(var(--from) * 4deg)) scale(0.95); }
    93% { transform: rotate(calc(var(--from) * -1.5deg)) scale(1.02); }
    100% { transform: none; }
  }
  @media (prefers-reduced-motion: reduce) { .ask { animation: none; } }
  .ask.rolling .choices { pointer-events: none; }
  .ask .choices { font-size: max(16px, 0.62em); font-weight: 400; }
  .choices { display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; }
  .choices a, .quiz .submit, .rank-list button {
    font: 700 1em/1 var(--sans); padding: 0.6em 1.1em; border: 2px solid #000; border-radius: 0; background: #fff; color: #000; cursor: pointer;
  }
  .quiz .submit { background: #538d4e; border-color: #538d4e; color: #fff; }
  .choices a { border: 0; font-weight: 300; }
  .choices .yes { background: #bf0a13; color: #fff; }
  .choices a:hover, .quiz .submit:hover, .rank-list button:hover { opacity: 0.8; }

  .quiz { font-size: max(17px, 2.2cqw); line-height: 1.3; }
  .quiz fieldset { margin: 0 0 2.2em; padding: 0; border: 0; min-width: 0; }
  .quiz legend { display: grid; grid-template-columns: 1.8em 1fr; padding: 0; margin-bottom: 0.8em; font-family: var(--sans); font-weight: 700; }
  .quiz label { display: flex; gap: 0.5em; align-items: baseline; margin: 0 0 0.4em 1.8em; cursor: pointer; }
  .quiz input[type="text"] { margin-left: 1.8em; width: min(100% - 1.8em, 20em); font: inherit; padding: 0.3em 0.4em; border: 0; border-bottom: 2px solid #000; border-radius: 0; background: transparent; }
  .quiz input[type="text"]:focus { outline: none; border-color: #538d4e; }
  .quiz input[type="radio"], .quiz input[type="checkbox"] { accent-color: #538d4e; }
  .rank-list { margin: 0 0 0 1.8em; padding: 0; list-style: none; counter-reset: r; }
  .rank-list li { display: flex; align-items: center; gap: 0.4em; margin-bottom: 0.4em; counter-increment: r; }
  .rank-list li::before { content: counter(r); width: 1.2em; font-family: var(--sans); }
  .rank-list li span { flex: 1; }
  .rank-list button { padding: 0.25em 0.55em; font-size: 0.85em; }
  .quiz .submit { font-size: 1.1em; }
  .result { text-align: center; font-family: var(--sans); }
  .result .thanks { margin: 0 0 1.2em; font: 700 max(32px, 7cqw)/1.1 var(--sans); }
</style>
</head>
<body>
${content}
${askDialog(ask)}
</body>
</html>`;
}
