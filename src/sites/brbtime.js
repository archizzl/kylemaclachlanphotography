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
 *   /og.jpg                    the link preview image (brbtime-og.js); pages showing a piece are
 *                              captioned with its title and opening, others "BRB TIME"
 * Every page but the front has the page's tag or section at the top, with an arrow back up a level,
 * so the whole site can be got around by clicking. One piece shows at a time, in a centred column;
 * it has its number in its section (oldest is 1), its title and its date (12/3/26), then the writing.
 * Hidden tags don't apply here, but for now only poems in quiz tier 1 are shown.
 * Fonts: Figtree and Newsreader, free stand-ins for Articulat and Richmond Text.
 */

import { escapeHtml as e } from "../util.js";
import { excerpt } from "../markdown.js";
import { ICON_JPEG } from "./brbtime-icon.js";
import { OG_JPEG } from "./brbtime-og.js";

export const BRBTIME = { username: "brb", title: "brbtime" };
const ORIGIN = "https://brbti.me";
const OG_TITLE = "BRB TIME";

// The front page's words, placed as in the design (a 1200×1200 square): x and y are the left edge
// and baseline, w the word's width.
const BLOG_W = 457; // "blog" with the same letter spacing "blogs" had
export const SECTIONS = [
  { path: "art-and-design", name: "art & design", type: "Art & design", color: "#56318b", x: 320, y: 305, size: 96, w: 551 },
  { path: "blog", name: "blog", type: "Blog", color: "#ff9e13", x: 79, y: 492, size: 218, w: BLOG_W },
  { path: "poems", name: "poems", type: "Poem", color: "#bf0404", x: 477, y: 683, size: 200, w: 616 },
  { path: "short-stories", name: "short stories", type: "Short story", color: "#1b9eaa", x: 170, y: 833, size: 125, w: 737 },
];
const CLOUD = "poems";
const CLOUD_FIELD = "emotion";
// For now, until the quiz is made, only quiz tier 1 poems show.
const QUIZ = { field: "quiz_tier", tier: "1" };
const ICONS = new Set(["favicon.jpg", "favicon.ico", "apple-touch-icon.png"]);
const enc = encodeURIComponent;

export async function brbtimeSite(env, url) {
  const raw = url.pathname.split("/").filter(Boolean);
  let path;
  try {
    path = raw.map(decodeURIComponent);
  } catch {
    return null;
  }
  if (!path.length) return home();
  if (path.length === 1 && ICONS.has(path[0])) return jpeg(ICON_JPEG);
  if (path.length === 1 && path[0] === "og.jpg") return jpeg(OG_JPEG);
  if (path[0] === "blogs") return Response.redirect(new URL(["", "blog", ...raw.slice(1)].join("/"), url).toString(), 301);
  if (path.length > 3) return null;

  const { results } = await env.DB.prepare(
    `SELECT p.id, p.slug, p.title, p.date, p.body_md, p.body_html, p.fields_json FROM posts p JOIN users u ON u.id = p.user_id
     WHERE u.username = ? AND u.disabled = 0 AND p.published = 1 ORDER BY p.date, p.id`
  ).bind(BRBTIME.username).all();
  const posts = results
    .map(p => ({ ...p, fields: parseFields(p.fields_json) }))
    .filter(p => !hasTag(p, "type", "Poem") || hasTag(p, QUIZ.field, QUIZ.tier));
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
    return reader(cur && slug !== undefined ? cur.title : title, top, all, cur, p => `${base}/${enc(p.slug)}`);
  };

  const section = SECTIONS.find(s => s.path === path[0]);
  if (section?.path === CLOUD) {
    if (path.length === 1) return cloud(section, bar(section.name, "/"), bySection.get(section));
    const tag = path[1].toLowerCase();
    const list = bySection.get(section).filter(p => hasTag(p, CLOUD_FIELD, tag));
    if (!list.length) return null;
    const name = tagsOf(list[0], CLOUD_FIELD).find(t => t.toLowerCase() === tag);
    return read(`${name} — ${section.name}`, bar(name, `/${CLOUD}`), section, list, tagHref(name), path[2]);
  }
  if (section) {
    if (path.length > 2) return null;
    return read(section.name, bar(section.name, "/"), section, bySection.get(section), `/${section.path}`, path[1]);
  }
  if (path.length === 1) {
    const post = posts.find(p => p.slug === path[0]);
    if (!post) return null;
    const to = ownHref(post);
    if (to) return Response.redirect(new URL(to, url).toString(), 301);
    const s = sectionOf(post);
    const [one] = numbered(s, [post]);
    return reader(post.title, s ? bar(s.name, `/${s.path}`) : bar(BRBTIME.title, "/"), [one], one, () => "");
  }
  return null;
}

function jpeg(base64) {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  return new Response(bytes, { headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=86400" } });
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

function home() {
  const words = SECTIONS.map(
    s =>
      // The box behind the word catches the pointer between its letters too, so hovering doesn't flicker.
      `<a href="/${s.path}"><rect x="${s.x}" y="${s.y - Math.round(s.size * 0.72)}" width="${s.w}" height="${Math.round(s.size * 0.92)}" fill="none" pointer-events="all"/><text x="${s.x}" y="${s.y}" font-size="${s.size}" textLength="${s.w}" lengthAdjust="spacing" style="--c:${s.color}">${e(s.name)}</text></a>`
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
      return `<a href="${tagHref(tag)}" style="font-size:${(1 + weight * 1.8).toFixed(2)}em">${e(tag)}</a>`;
    })
    .join("\n");
  return shell(
    `${section.name} — ${BRBTIME.title}`,
    `${top}
<main class="cloud">${words || `<p class="empty">nothing here yet.</p>`}</main>`
  );
}

// One piece in the column, and beside it (above it on narrow screens) every piece of its list,
// when there's more than one, with the one showing marked.
function reader(title, top, list, cur, href) {
  const toc =
    list.length > 1
      ? `<nav class="toc" aria-label="contents"><ol>${list
          .map(p => `<li><a href="${e(href(p))}"${p.id === cur.id ? ' aria-current="page"' : ""}><span class="tn">${p.n}</span>${e(p.title)}</a></li>`)
          .join("")}</ol></nav>`
      : "";
  const body = cur
    ? `<article class="piece">
<header><span class="n">${cur.n}</span><h2>${e(cur.title)}</h2><time datetime="${e(cur.date)}">${shortDate(cur.date)}</time></header>
<div class="body">${cur.body_html}</div>
</article>`
    : `<p class="empty">nothing here yet.</p>`;
  const og = cur ? { title: cur.title, description: excerpt(cur.body_md) } : undefined;
  return shell(`${title} — ${BRBTIME.title}`, `${top}\n<div class="reader">${toc}<main class="col">${body}</main></div>`, og);
}

// Link previews show the piece on the page, when there is one, and otherwise the site's name.
function shell(title, content, og = { title: OG_TITLE }) {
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
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;700&family=Newsreader:ital,opsz,wght@0,6..72,400;1,6..72,400&display=swap">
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
    background: conic-gradient(in oklch longer hue, oklch(64% 0.2 25), oklch(64% 0.2 25));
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
  .body img { display: block; max-width: 100%; height: auto; }
  .empty { margin: 0; font-size: max(17px, 2.906cqw); }
</style>
</head>
<body>
${content}
</body>
</html>`;
}
