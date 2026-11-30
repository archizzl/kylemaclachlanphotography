/*
 * brbtime.kylemaclachlanphotography.org: a hand-made site for the brb blog, served by the
 * kmp-previews Worker (src/preview.js, SITES).
 *   /                  four words: art & design, blogs, poems, short stories
 *   /blogs, /short-stories, /art-and-design
 *                      every published piece with that Type tag, one per screen
 *   /poems             a cloud of every published poem's Emotion tags
 *   /poems/<tag>       every published poem with that tag
 *   /<slug>            one piece
 * Each piece shows its number in its section (oldest is 1), its title and its month/year, then the
 * writing. Hidden tags don't apply here: every published piece of a section is shown.
 * Fonts: Figtree and Newsreader, free stand-ins for Articulat and Richmond Text.
 */

import { escapeHtml as e } from "../util.js";

export const BRBTIME = { username: "brb", title: "brbtime" };

// The front page's words, placed as in the design (a 1200×1200 square): x and y are the left edge
// and baseline, w the word's width.
export const SECTIONS = [
  { path: "art-and-design", name: "art & design", type: "Art & design", color: "#56318b", x: 320, y: 305, size: 96, w: 551 },
  { path: "blogs", name: "blogs", type: "Blog", color: "#ff9e13", x: 79, y: 492, size: 218, w: 564 },
  { path: "poems", name: "poems", type: "Poem", color: "#bf0404", x: 477, y: 683, size: 200, w: 616 },
  { path: "short-stories", name: "short stories", type: "Short story", color: "#1b9eaa", x: 170, y: 833, size: 125, w: 737 },
];
const CLOUD = "poems";
const CLOUD_FIELD = "emotion";
const COLORS = SECTIONS.map(s => s.color);

export async function brbtimeSite(env, url) {
  const parts = url.pathname.split("/").filter(Boolean);
  let path;
  try {
    path = parts.map(decodeURIComponent);
  } catch {
    return null;
  }
  if (!path.length) return home();
  if (path.length > 2) return null;

  const { results } = await env.DB.prepare(
    `SELECT p.id, p.slug, p.title, p.date, p.body_html, p.fields_json FROM posts p JOIN users u ON u.id = p.user_id
     WHERE u.username = ? AND u.disabled = 0 AND p.published = 1 ORDER BY p.date, p.id`
  ).bind(BRBTIME.username).all();
  const posts = results.map(p => ({ ...p, fields: parseFields(p.fields_json) }));
  const bySection = new Map(SECTIONS.map(s => [s, posts.filter(p => hasTag(p, "type", s.type))]));
  const numbered = (s, list) => list.map(p => ({ ...p, n: bySection.get(s).indexOf(p) + 1 }));

  const section = SECTIONS.find(s => s.path === path[0]);
  if (section && path.length === 1) {
    if (section.path === CLOUD) return cloud(section, bySection.get(section));
    return pieces(section.name, nav(section, "/"), numbered(section, bySection.get(section)));
  }
  if (section?.path === CLOUD) {
    const tag = path[1].toLowerCase();
    const list = bySection.get(section).filter(p => hasTag(p, CLOUD_FIELD, tag));
    if (!list.length) return null;
    const name = tagsOf(list[0], CLOUD_FIELD).find(t => t.toLowerCase() === tag);
    return pieces(`${name} — ${section.name}`, nav(section, `/${section.path}`), numbered(section, list));
  }
  if (path.length === 1) {
    const post = posts.find(p => p.slug === path[0]);
    if (!post) return null;
    const s = SECTIONS.find(s => bySection.get(s).includes(post));
    const one = s ? numbered(s, [post]) : [{ ...post, n: "" }];
    return pieces(post.title, s ? nav(s, `/${s.path}`) : "", one, true);
  }
  return null;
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

// "2026-11-23" -> "11/26"
export function monthYear(date) {
  const m = /^(\d{4})-(\d{2})/.exec(date || "");
  return m ? `${Number(m[2])}/${m[1].slice(2)}` : "";
}

// A steady number from a string, so the cloud looks the same on every visit.
function hash(s) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return (h >>> 0) / 4294967296;
}

const tagHref = tag => `/${CLOUD}/${encodeURIComponent(tag.toLowerCase())}`;

function home() {
  const words = SECTIONS.map(
    s =>
      `<a href="/${s.path}"><text x="${s.x}" y="${s.y}" font-size="${s.size}" textLength="${s.w}" lengthAdjust="spacing" fill="${s.color}">${e(s.name)}</text></a>`
  ).join("\n");
  return shell(
    BRBTIME.title,
    `<main class="home"><svg viewBox="0 0 1200 1200" role="img" aria-label="${e(BRBTIME.title)}">
${words}
</svg></main>`
  );
}

// The way back up: above the cloud, and after the last piece so each piece starts at the top.
function nav(s, href) {
  return `<nav class="top"><a href="${href}" style="color:${s.color}">${e(s.name)}</a></nav>`;
}

function cloud(section, poems) {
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
      const color = COLORS[Math.floor(hash(tag + "#") * COLORS.length)];
      return `<a href="${tagHref(tag)}" style="color:${color};font-size:${(1 + weight * 1.8).toFixed(2)}em">${e(tag)}</a>`;
    })
    .join("\n");
  return shell(
    `${section.name} — ${BRBTIME.title}`,
    `${nav(section, "/")}
<main class="cloud">${words || `<p class="empty">nothing here yet.</p>`}</main>`
  );
}

function pieces(title, top, list, single = false) {
  const h = single ? "h1" : "h2";
  const body = list.length
    ? list
        .map(
          p => `<article class="piece">
<header><span class="n">${p.n}</span><${h}><a href="/${e(p.slug)}">${e(p.title)}</a></${h}><time datetime="${e(p.date)}">${monthYear(p.date)}</time></header>
<div class="body">${p.body_html}</div>
</article>`
        )
        .join("\n")
    : `<p class="empty">nothing here yet.</p>`;
  return shell(title === BRBTIME.title ? title : `${title} — ${BRBTIME.title}`, `<main>${body}</main>\n${top}`);
}

function shell(title, content) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${e(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Figtree:wght@700&family=Newsreader:ital,opsz,wght@0,6..72,400;1,6..72,400&display=swap">
<style>
  :root { --sans: "Figtree", "Helvetica Neue", Arial, sans-serif; --serif: "Newsreader", Georgia, serif; --pad: max(16px, 3.55vw); }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: #fff; color: #000; }
  body { font-family: var(--serif); }
  a { color: inherit; text-decoration: none; }
  ::selection { background: #000; color: #fff; }

  .home { display: grid; place-items: center; min-height: 100svh; }
  .home svg { display: block; width: min(100vw, 100svh); height: min(100vw, 100svh); font-family: var(--sans); font-weight: 700; }
  .home a:hover text, .home a:focus-visible text { text-decoration: underline; text-decoration-thickness: 0.06em; text-underline-offset: 0.08em; }

  .top { padding: var(--pad); font: 700 max(18px, 2vw)/1 var(--sans); letter-spacing: -0.02em; }
  .top a:hover { text-decoration: underline; }

  .cloud {
    display: flex; flex-wrap: wrap; justify-content: center; align-items: baseline; gap: 0.15em 0.35em;
    max-width: 1400px; margin: 0 auto; padding: var(--pad);
    font: 700 max(16px, 1.9vw)/1 var(--sans); letter-spacing: -0.03em;
  }
  .cloud a:hover, .cloud a:focus-visible { text-decoration: underline; text-decoration-thickness: 0.06em; }

  .piece { min-height: 100svh; padding: var(--pad); }
  .piece header {
    display: grid; grid-template-columns: minmax(max-content, 1fr) minmax(0, auto) minmax(max-content, 1fr);
    column-gap: 1em; align-items: baseline;
    font: 700 max(22px, 3.55vw)/1.1 var(--sans); letter-spacing: -0.01em;
  }
  .piece h1, .piece h2 { margin: 0; font: inherit; text-align: center; overflow-wrap: anywhere; }
  .piece h1 a:hover, .piece h2 a:hover { text-decoration: underline; }
  .piece time { text-align: right; }
  .body { margin-top: max(28px, 6.3vw); font-size: max(19px, 2.7vw); line-height: 1.2; overflow-wrap: break-word; }
  .body > :first-child { margin-top: 0; }
  .body p { margin: 0 0 1.2em; }
  .body a { text-decoration: underline; }
  .body img { display: block; max-width: 100%; height: auto; }
  .empty { padding: var(--pad); margin: 0; font-size: max(19px, 2.7vw); }
</style>
</head>
<body>
${content}
</body>
</html>`;
}
