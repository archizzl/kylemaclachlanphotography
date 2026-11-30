/*
 * brbtime.kylemaclachlanphotography.org: a hand-made site for the brb blog, served by the
 * kmp-previews Worker (src/preview.js, SITES).
 *   /                          four words: art & design, blogs, poems, short stories
 *   /blogs, /short-stories, /art-and-design
 *                              every published piece with that Type tag
 *   /blogs/<slug> (etc.)       one piece
 *   /poems                     a cloud of every published poem's Emotion tags
 *   /poems/<tag>               every published poem with that tag
 *   /poems/<tag>/<slug>        one poem
 *   /<slug>                    goes to the piece's address above (or shows it, if it has none)
 * Every page but the front has the page's tag or section at the top, with an arrow back up a level,
 * so the whole site can be got around by clicking. Pieces sit in a centred column; each shows its
 * number in its section (oldest is 1), its title and its month/year, then the writing. Hidden tags
 * don't apply here: every published piece of a section is shown.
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
  let path;
  try {
    path = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  if (!path.length) return home();
  if (path.length > 3) return null;

  const { results } = await env.DB.prepare(
    `SELECT p.id, p.slug, p.title, p.date, p.body_html, p.fields_json FROM posts p JOIN users u ON u.id = p.user_id
     WHERE u.username = ? AND u.disabled = 0 AND p.published = 1 ORDER BY p.date, p.id`
  ).bind(BRBTIME.username).all();
  const posts = results.map(p => ({ ...p, fields: parseFields(p.fields_json) }));
  const bySection = new Map(SECTIONS.map(s => [s, posts.filter(p => hasTag(p, "type", s.type))]));
  const sectionOf = p => SECTIONS.find(s => bySection.get(s).some(q => q.id === p.id));
  const numbered = (s, list) => list.map(p => ({ ...p, n: s ? bySection.get(s).findIndex(q => q.id === p.id) + 1 : "" }));
  // A piece's own address: under its section, and for poems under their first tag.
  const ownHref = p => {
    const s = sectionOf(p);
    if (!s) return null;
    if (s.path !== CLOUD) return `/${s.path}/${encodeURIComponent(p.slug)}`;
    const tag = tagsOf(p, CLOUD_FIELD)[0];
    return tag ? `${tagHref(tag)}/${encodeURIComponent(p.slug)}` : null;
  };

  const section = SECTIONS.find(s => s.path === path[0]);
  if (section?.path === CLOUD && path.length > 1) {
    const tag = path[1].toLowerCase();
    const list = bySection.get(section).filter(p => hasTag(p, CLOUD_FIELD, tag));
    if (!list.length) return null;
    const name = tagsOf(list[0], CLOUD_FIELD).find(t => t.toLowerCase() === tag);
    const top = bar(name, `/${CLOUD}`);
    if (path.length === 2) {
      return pieces(`${name} — ${section.name}`, top, numbered(section, list), p => `${tagHref(name)}/${encodeURIComponent(p.slug)}`);
    }
    const post = list.find(p => p.slug === path[2]);
    return post ? pieces(post.title, bar(name, tagHref(name)), numbered(section, [post])) : null;
  }
  if (path.length === 3) return null;
  if (section) {
    const top = bar(section.name, "/");
    if (path.length === 1) {
      if (section.path === CLOUD) return cloud(section, top, bySection.get(section));
      return pieces(section.name, top, numbered(section, bySection.get(section)), ownHref);
    }
    const post = bySection.get(section).find(p => p.slug === path[1]);
    return post ? pieces(post.title, bar(section.name, `/${section.path}`), numbered(section, [post])) : null;
  }
  if (path.length === 1) {
    const post = posts.find(p => p.slug === path[0]);
    if (!post) return null;
    const to = ownHref(post);
    if (to) return Response.redirect(new URL(to, url).toString(), 301);
    const s = sectionOf(post);
    return pieces(post.title, s ? bar(s.name, `/${s.path}`) : bar(BRBTIME.title, "/"), numbered(s, [post]));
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

// The top of every page but the front: an arrow back up a level, and what the page is.
function bar(label, back) {
  return `<header class="top"><a class="back" href="${e(back)}" aria-label="back"><svg viewBox="0 0 66 67" aria-hidden="true"><path d="M60 61 6 7M6 7l26 1M6 7l1 26"/></svg></a><h1>${e(label)}</h1></header>`;
}

function cloud(section, top, poems) {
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
    `${top}
<main class="cloud">${words || `<p class="empty">nothing here yet.</p>`}</main>`
  );
}

// Pieces in a column under the page's bar. `href` links each title to the piece's own page (none on
// that page itself).
function pieces(title, top, list, href) {
  const body = list.length
    ? list
        .map(p => {
          const t = href ? `<a href="${e(href(p) || `/${encodeURIComponent(p.slug)}`)}">${e(p.title)}</a>` : e(p.title);
          return `<article class="piece">
<header><span class="n">${p.n}</span><h2>${t}</h2><time datetime="${e(p.date)}">${monthYear(p.date)}</time></header>
<div class="body">${p.body_html}</div>
</article>`;
        })
        .join("\n")
    : `<p class="empty">nothing here yet.</p>`;
  return shell(`${title} — ${BRBTIME.title}`, `${top}\n<main class="col">${body}</main>`);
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
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;700&family=Newsreader:ital,opsz,wght@0,6..72,400;1,6..72,400&display=swap">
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

  .top { display: flex; align-items: center; gap: 0.9em; padding: max(12px, 1.43vw) var(--pad) 0 max(16px, 8.3vw); color: #538d4e; font: 400 max(30px, 3.86vw)/1 var(--sans); }
  .top h1 { margin: 0; font: inherit; overflow-wrap: anywhere; }
  .back { flex: none; display: block; width: 1.22em; height: 1.24em; }
  .back svg { display: block; width: 100%; height: 100%; fill: none; stroke: currentColor; stroke-width: 6; stroke-linecap: round; stroke-linejoin: round; }
  .back:hover, .back:focus-visible { opacity: 0.7; }

  .cloud {
    display: flex; flex-wrap: wrap; justify-content: center; align-items: baseline; gap: 0.15em 0.35em;
    max-width: 1400px; margin: 0 auto; padding: var(--pad);
    font: 700 max(16px, 1.9vw)/1 var(--sans); letter-spacing: -0.03em;
  }
  .cloud a:hover, .cloud a:focus-visible { text-decoration: underline; text-decoration-thickness: 0.06em; }

  /* The column is fig. 2's slide scaled down: every size is a share of its width. */
  .col { width: max(52.15vw, min(100vw - 32px, 640px)); margin: 0 auto; padding: max(36px, 5.76vw) 0 max(40px, 6.4vw); container-type: inline-size; }
  .piece + .piece { margin-top: max(40px, 7.3cqw); }
  .piece header {
    display: grid; grid-template-columns: minmax(max-content, 1fr) minmax(0, auto) minmax(max-content, 1fr);
    column-gap: 1em; align-items: baseline;
    font: 700 max(20px, 3.82cqw)/1.1 var(--sans); letter-spacing: -0.01em;
  }
  .piece h2 { margin: 0; font: inherit; text-align: center; overflow-wrap: anywhere; }
  .piece h2 a:hover, .piece h2 a:focus-visible { text-decoration: underline; }
  .piece time { text-align: right; }
  .body { margin-top: max(24px, 6.78cqw); font-size: max(17px, 2.906cqw); line-height: 1.2; overflow-wrap: break-word; }
  .body > :first-child { margin-top: 0; }
  .body > :last-child { margin-bottom: 0; }
  .body p { margin: 0 0 1.2em; }
  .body a { text-decoration: underline; }
  .body img { display: block; max-width: 100%; height: auto; }
  .empty { margin: 0; font-size: max(17px, 2.906cqw); }
</style>
</head>
<body>
${content}
</body>
</html>`;
}
