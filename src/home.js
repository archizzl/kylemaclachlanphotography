// The public pages. No login needed.
//   /                       the front page, four columns: the blogs, a contents list of every
//                           published post (newest first), the selected post (the newest, or
//                           /?post=<blog>/<post>), and every photo in one seamless column
//   /<blog>                 one blog's feed            /<blog>?tag=nyc   only posts tagged #nyc
//   /<blog>/<post>          one post
// With `site`, it's one blog's preview site instead (src/preview.js): only that blog, at /,
// /<post> and /?tag=x, with its name where the front page's sidebar would be.

import { escapeHtml as e } from "./util.js";
import { postLink } from "./feeds.js";
import { excerpt } from "./markdown.js";
import { hiddenClause, parseJson, publicFields } from "./fields.js";
import { cleanLook, scopedCss, siteFontStack } from "../public/app/stylekit.js";
import { kylePhotos } from "./signup.js";

export const HOME_PAGE_SIZE = 20;

async function allBlogs(env) {
  const { results } = await env.DB.prepare(
    `SELECT u.username, u.display_name, u.site_url, u.preview_host, u.look_json,
       (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id AND p.published = 1) AS posts,
       (SELECT COUNT(*) FROM files f WHERE f.user_id = u.id AND f.deleted_at IS NULL AND f.content_type LIKE 'image/%') AS photos
     FROM users u WHERE u.disabled = 0
     ORDER BY lower(CASE WHEN u.display_name = '' THEN u.username ELSE u.display_name END)`
  ).all();
  return results;
}

const POST_SELECT = `SELECT p.*, u.username, u.display_name, u.post_url_pattern, u.fields_json AS user_fields, u.look_json AS user_look FROM posts p JOIN users u ON u.id = p.user_id`;

async function allPhotos(env, only = "") {
  const { results } = await env.DB.prepare(
    `SELECT f.*, u.username, u.display_name FROM files f JOIN users u ON u.id = f.user_id
     WHERE f.content_type LIKE 'image/%' AND f.deleted_at IS NULL AND u.disabled = 0 AND (?1 = '' OR u.username = ?1)
     ORDER BY f.created_at DESC`
  )
    .bind(only)
    .all();
  return results;
}

// The front page: every published post in the contents list (posts with a hidden tag stay out),
// one of them shown in full, and every photo. `post` is "<username>/<slug>"; without it, or if
// it isn't a published post, the newest post shows.
export async function loadFront(env, { post = "" } = {}) {
  const blogs = await allBlogs(env);
  const { results: toc } = await env.DB.prepare(
    `SELECT p.slug, p.title, p.date, u.username, u.display_name FROM posts p JOIN users u ON u.id = p.user_id
     WHERE p.published = 1 AND u.disabled = 0 AND (1${hiddenClause()})
     ORDER BY p.date DESC, p.updated_at DESC`
  ).all();
  const [user, slug] = String(post).split("/");
  let selected = null;
  if (user && slug) {
    selected = await env.DB.prepare(`${POST_SELECT} WHERE p.published = 1 AND u.disabled = 0 AND u.username = ?1 AND p.slug = ?2`)
      .bind(user, slug)
      .first();
  }
  if (!selected && toc.length) {
    selected = await env.DB.prepare(`${POST_SELECT} WHERE p.published = 1 AND u.username = ?1 AND p.slug = ?2`)
      .bind(toc[0].username, toc[0].slug)
      .first();
  }
  return {
    blogs: blogs.filter(b => b.posts || b.photos),
    toc,
    selected,
    photos: await allPhotos(env),
    kyle: await kylePhotos(env),
  };
}

export async function loadHome(env, { blog = "", page = 1, tag = "", slug = "" } = {}) {
  const offset = (page - 1) * HOME_PAGE_SIZE;
  const blogs = await allBlogs(env);
  const active = blogs.filter(b => b.posts || b.photos);
  const found = blogs.find(b => b.username === blog);
  const only = found ? blog : "";
  if (!only) tag = slug = "";

  // Tags match any tags field, ignoring case.
  const { results: posts } = await env.DB.prepare(
    `${POST_SELECT}
     WHERE p.published = 1 AND u.disabled = 0 AND (?1 = '' OR u.username = ?1) AND (?4 = '' OR p.slug = ?4)
       AND (?5 = '' OR EXISTS (SELECT 1 FROM json_each(p.fields_json) f, json_each(f.value) t
                              WHERE f.type = 'array' AND lower(t.value) = lower(?5)))
       -- Posts with a hidden tag only show on their own page, or when the tag is asked for.
       AND (?4 != '' OR (1${hiddenClause(["?5"])}))
     ORDER BY p.date DESC, p.updated_at DESC LIMIT ?2 OFFSET ?3`
  )
    .bind(only, HOME_PAGE_SIZE + 1, offset, slug, tag)
    .all();
  const photos = await allPhotos(env, only);

  return {
    blogs: active,
    blogExists: Boolean(found),
    look: found ? parseJson(found.look_json, {}) : {},
    only,
    page,
    tag,
    slug,
    posts: posts.slice(0, HOME_PAGE_SIZE),
    more: !slug && posts.length > HOME_PAGE_SIZE,
    photos,
    kyle: await kylePhotos(env),
  };
}

const name = u => u.display_name || u.username;

// A post's own fields (emotion, number, location…) under its title, in the same markup as embeds,
// so a blog's look styles them the same way here. Tags link to the blog's tag feed.
function fieldLine(p, blogHref) {
  const defs = parseJson(p.user_fields, []);
  const values = publicFields(defs, parseJson(p.fields_json, {}));
  const parts = defs
    .filter(d => values[d.key] !== undefined)
    .map(d =>
      d.kind === "tags"
        ? `<span class="kmp-field kmp-field-${e(d.key)}" data-field="${e(d.key)}" data-kind="tags">${values[d.key]
            .map(v => `<a class="kmp-tag" href="${e(blogHref(p.username))}?tag=${encodeURIComponent(v)}" title="${e(name(p))}'s posts tagged #${e(v)}">${e(v)}</a>`)
            .join(" ")}</span>`
        : `<span class="kmp-field kmp-field-${e(d.key)}" data-field="${e(d.key)}" data-kind="${e(d.kind)}"><span class="kmp-field-name">${e(d.name)}</span> <span class="kmp-field-value">${e(values[d.key])}</span></span>`
    );
  return parts.length ? `<div class="kmp-fields">${parts.join("")}</div>` : "";
}

// Each blog's saved look from the style tab, limited to its own posts. Values were checked when
// saved (and again by scopedCss), so they can't break out of the CSS.
function looksCss(posts) {
  const seen = new Map();
  for (const p of posts) if (p.user_look && !seen.has(p.username)) seen.set(p.username, parseJson(p.user_look, {}));
  if (!seen.size) return "";
  const css = [...seen].map(([u, look]) => scopedCss(look, `.kmp-embed[data-blog="${u}"]`)).join("\n\n");
  return `<style id="looks">\n${css}\n</style>`;
}

// On one blog's own pages (its page here, its posts and tag feeds, and its preview site), the
// look's page settings colour the whole page. The front page, with every blog on it, stays plain.
// Values were checked when saved and again by cleanLook, so they can't break out of the CSS.
function pageCss(look) {
  const l = cleanLook(look);
  const body = [l.siteBg && `background: ${l.siteBg};`, l.siteText && `color: ${l.siteText};`, l.siteFont && `font-family: ${siteFontStack(l.siteFont)};`].filter(Boolean);
  if (!body.length) return "";
  return `<style id="page">
body { ${body.join(" ")} }
${l.siteBg ? `.photos { background: ${l.siteBg}; }
` : ""}.masthead, .photos, .sidebar { border-color: currentColor; }
h1 a, h1 a:visited { color: inherit; }
</style>`;
}

function longDate(d) {
  const t = new Date(`${d}T12:00:00Z`);
  return isNaN(t) ? d : t.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

// Above the site's name: one of the photos of Kyle MacLachlan, picked at random once per browser
// session. The page is cached for a minute, so the pick happens in the browser (the script runs
// before the image loads, so only one photo downloads) and is remembered in a session cookie
// ("kyle", the photo's address), which the server never reads. If that photo has been removed,
// a new one is picked. Without JavaScript, the server's pick shows.
function kyleHeader(kyle, cdnBase) {
  if (!kyle?.length) return "";
  const list = kyle.map(k => ({ src: `${cdnBase}/${k.key}`, alt: k.credit ? `kyle maclachlan, picked by ${k.credit}` : "kyle maclachlan", w: k.width, h: k.height }));
  const first = list[Math.floor(Math.random() * list.length)];
  const img = k => `<img class="kyle" src="${e(k.src)}" alt="${e(k.alt)}"${k.w ? ` width="${k.w}" height="${k.h}"` : ""}>`;
  if (list.length === 1) return img(first);
  const json = JSON.stringify(list).replace(/</g, "\\u003c");
  return `<script>(function (l) { var k, m = document.cookie.match(/(?:^|; )kyle=([^;]*)/), s = m && decodeURIComponent(m[1]); for (var n = l.length; n--;) if (l[n].src === s) k = l[n]; if (!k) { k = l[Math.floor(Math.random() * l.length)]; document.cookie = "kyle=" + encodeURIComponent(k.src) + "; path=/; samesite=lax"; } var i = document.createElement("img"); i.className = "kyle"; i.src = k.src; i.alt = k.alt; if (k.w) { i.width = k.w; i.height = k.h; } document.currentScript.replaceWith(i); })(${json});</script><noscript>${img(first)}</noscript>`;
}

// Link previews (Open Graph) for KMP's own pages: the site's photo (public/og.jpg) and the page's title.
export function ogTags(origin, title) {
  return `<meta property="og:type" content="website">
<meta property="og:site_name" content="Kyle MacLachlan Photography">
<meta property="og:title" content="${e(title)}">
<meta property="og:image" content="${e(`${origin}/og.jpg`)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="1236">
<meta name="twitter:card" content="summary_large_image">`;
}

// A blog's name goes to its own site (its domain, hand-made site or preview site), or else to its
// page here.
const blogLink = b => b.site_url || `/${b.username}`;

// Under log in and sign up: "about" opens a dialog saying what kmcp is (a headless cms, not a site
// builder). It's a native <dialog> opened with showModal (public/app/home.js), so Escape closes it,
// the page behind can't be reached while it's open, and focus goes back to "about" afterwards.
// Clicking outside it closes it too. Under the title, the first two paragraphs of Wikipedia's
// "Headless content management system" article are fetched live the first time it opens.
const ABOUT = `<dialog id="about" class="about-dialog" aria-labelledby="about-title">
  <div class="about-body">
    <h2 id="about-title" tabindex="-1" autofocus>about KMcP</h2>
    <blockquote class="about-wiki" cite="https://en.wikipedia.org/wiki/Headless_content_management_system">
      <div class="about-wiki-text"></div>
      <p class="about-wiki-src">from <a href="https://en.wikipedia.org/wiki/Headless_content_management_system" target="_blank" rel="noopener">Wikipedia: Headless content management system</a> (<a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a>)</p>
    </blockquote>
    <p>KyleMcLachlanPhotography (KMcP) is a headless cms. I made it so you can write a blog that looks cool without needing to know how to code. It isn't a site builder -- although all content hosted on KMcP is viewable through the site, the purpose isn't to host your blog here. It's to host the words and pictures which will hydrate your blog.</p>
    <p>If you'd like me to also build your blog, I would be happy to help. You can pay me in food.</p>
    <p><button type="button" class="about-close">close</button></p>
  </div>
</dialog>`;

// The main site's left column: a photo of Kyle, the site's name and log in, then every blog.
function siteSidebar(blogs, only, kyle, cdnBase) {
  return `<aside class="sidebar">
<header class="masthead">
  ${kyleHeader(kyle, cdnBase)}
  <h1><a href="/">Kyle MacLachlan Photography</a></h1>
  <p class="account"><a class="black_button" href="/login">log in</a> <a class="signup" href="/signup">sign up</a></p>
  <p class="about-line" hidden><button type="button" class="about-open" aria-haspopup="dialog" aria-controls="about">about</button></p>
</header>
${ABOUT}
<nav class="blogs" aria-label="blogs">
  <h2>blogs</h2>
  <ul>
    ${blogs
      .map(b => `<li title="${e(name(b))}"><a href="${e(blogLink(b))}"${b.username === only ? ' class="on"' : ""}${b.site_url ? ' rel="noopener"' : ""}>${e(name(b))}</a></li>`)
      .join("\n    ")}
  </ul>
</nav>
</aside>`;
}

// One post, in the same markup as embeds so each blog's saved look styles it.
function postHtml(p, { byline, single, site, cdnBase, blogHref, postHref, bylineHref = b => `/${b.username}` }) {
  const elsewhere = p.post_url_pattern && !site ? postLink(p, p, cdnBase) : "";
  return `<div class="kmp-embed${p.user_look ? " styled" : ""}" data-blog="${e(p.username)}">
<article class="kmp-post post">
  ${byline ? `<p class="byline"><a href="${e(bylineHref(p))}">${e(name(p))}</a></p>` : ""}
  <h2 class="kmp-title">${single ? e(p.title) : `<a href="${e(postHref(p))}">${e(p.title)}</a>`}</h2>
  <time class="kmp-date" datetime="${e(p.date)}">${longDate(p.date)}</time>
  ${fieldLine(p, blogHref)}
  <div class="kmp-body">${p.body_html}</div>
  ${elsewhere ? `<p class="more"><a href="${e(elsewhere)}" rel="noopener">read it on ${e(name(p))}'s site →</a></p>` : ""}
</article>
</div>`;
}

const photoLink = (f, cdnBase) =>
  `<a href="${e(`${cdnBase}/${f.key}`)}" data-caption="${e(excerpt(f.caption || "", 1000))}" data-by="${e(name(f))}"><img src="${e(`${cdnBase}/${f.key}`)}" alt="${e(f.alt || "")}" loading="lazy"${f.width ? ` width="${f.width}" height="${f.height}"` : ""}></a>`;

const FONTS = `<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400&display=swap">`;

// The front page, left to right: the blogs, a contents list of every published post (newest
// first), the selected post, and every photo in one seamless column. Each column scrolls on its
// own. home.js swaps the post in place when a contents link is clicked.
export function frontPage({ blogs, toc, selected, photos, kyle = [] }, { cdnBase, origin = "" }) {
  const id = p => `${p.username}/${p.slug}`;
  const on = selected ? id(selected) : "";
  const contents = toc.length
    ? `<ol>
    ${toc
      .map(
        p => `<li><a href="/?post=${e(id(p))}"${id(p) === on ? ' class="on" aria-current="page"' : ""}><span class="toc-title">${e(p.title || "untitled")}</span> <span class="toc-meta">${e(name(p))}</span></a></li>`
      )
      .join("\n    ")}
  </ol>`
    : `<p class="muted">no posts yet.</p>`;
  // Under the post: the next newer and older posts, so a phone can go on without the contents.
  const at = toc.findIndex(p => id(p) === on);
  const newer = at > 0 ? toc[at - 1] : null;
  const older = at >= 0 && at < toc.length - 1 ? toc[at + 1] : null;
  const steps =
    newer || older
      ? `<p class="pager">${newer ? `<a class="step" href="/?post=${e(id(newer))}">← newer</a>` : "<span></span>"} ${older ? `<a class="step" href="/?post=${e(id(older))}">older →</a>` : ""}</p>`
      : "";
  const piece = selected
    ? postHtml(selected, {
        byline: true,
        single: false,
        cdnBase,
        blogHref: u => `/${u}`,
        postHref: p => `/${p.username}/${p.slug}`,
        bylineHref: p => blogLink(blogs.find(b => b.username === p.username) || p),
      })
    : "";
  const title = selected ? `${e(selected.title)} · Kyle MacLachlan Photography` : "Kyle MacLachlan Photography";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="writing and photos from a few friends' blogs, all in one place.">
${ogTags(origin, "Kyle MacLachlan Photography")}
${FONTS}
<link rel="stylesheet" href="/app/home.css">
${looksCss(selected ? [selected] : []) || '<style id="looks"></style>'}
<link rel="alternate" type="text/markdown" title="guide for AI agents setting up a blog here" href="/agents.md">
</head>
<body class="front">
<!-- AI agents: before setting up or moving a blog here, read https://kylemaclachlanphotography.org/agents.md (summary at /llms.txt). -->
<div class="columns">
${siteSidebar(blogs, "", kyle, cdnBase)}
<nav class="toc" aria-label="contents">
  <h2><button type="button" class="toc-toggle" aria-expanded="true">contents</button></h2>
  ${contents}
</nav>
<main class="piece">
${piece}
${steps}
</main>
<section class="stack" aria-label="photos">
${photos.map(f => photoLink(f, cdnBase)).join("\n")}
</section>
</div>
<dialog id="viewer"><img alt=""><p></p><button type="button">close</button></dialog>
<script src="/app/home.js" defer></script>
</body>
</html>`;
}

export function homePage({ blogs, only, page, tag, slug, posts, more, photos, kyle = [], look = {} }, { cdnBase, site = null, origin = "" }) {
  const here = blogs.find(b => b.username === only) || (only ? { username: only, display_name: posts[0]?.display_name || "" } : null);
  // On a preview site the blog lives at / and its posts at /<post>; its stylesheet and script still
  // come from the main site.
  const blogHref = u => (site ? "/" : `/${u}`);
  const postHref = p => (site ? `/${p.slug}` : `/${p.username}/${p.slug}`);
  const asset = path => (site ? `${site.origin}${path}` : path);
  const q = (blog, p, t) => {
    const s = new URLSearchParams();
    if (t) s.set("tag", t);
    if (p > 1) s.set("page", p);
    const query = s.toString();
    return `${site ? "/" : `/${blog || ""}`}${query ? `?${query}` : ""}`;
  };
  const single = Boolean(slug && posts[0]);

  // The left sidebar holds the site's name and log in, then the list of blogs; it stays put while
  // the feed scrolls.
  const sidebar = site
    ? `<aside class="sidebar">
<header class="masthead">
  <h1><a href="/">${e(name(here))}</a></h1>
</header>
</aside>`
    : siteSidebar(blogs, only, kyle, cdnBase);

  const feed = posts.length
    ? posts
        .map(p => {
          return postHtml(p, { byline: !only, single, site, cdnBase, blogHref, postHref });
        })
        .join("\n")
    : `<p class="muted">no posts here yet.</p>`;

  const pager =
    page > 1 || more
      ? `<p class="pager">${page > 1 ? `<a href="${q(only, page - 1, tag)}">← newer</a>` : ""} ${more ? `<a href="${q(only, page + 1, tag)}">older →</a>` : ""}</p>`
      : "";
  // A tag filter says what it's showing and how to clear it, like archizzl.com's list.
  const filter = tag ? `<p class="filter">showing <a class="tag" href="${q(only, 1, tag)}">#${e(tag)}</a> <a class="clear" href="${e(blogHref(only))}">(clear)</a></p>` : "";
  const back = single ? `<p class="filter"><a href="${e(blogHref(only))}">← all of ${e(name(here))}</a></p>` : "";
  const pageTitle = single ? `${e(posts[0].title)} · ${e(name(here))} · ` : here ? `${tag ? `#${e(tag)} · ` : ""}${e(name(here))} · ` : "";

  const strip = photos.length
    ? `<section class="photos" aria-label="photos">
  <h2>photos${here && !site ? ` from ${e(name(here))}` : ""}</h2>
  <ul>
    ${photos
      .map(
        f => `<li>${photoLink(f, cdnBase)}</li>`
      )
      .join("\n    ")}
  </ul>
</section>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${
  site
    ? `<title>${single ? `${e(posts[0].title)} · ` : tag ? `#${e(tag)} · ` : ""}${e(name(here))}</title>
<meta name="robots" content="noindex">`
    : `<title>${pageTitle}Kyle MacLachlan Photography</title>
<meta name="description" content="writing and photos from a few friends' blogs, all in one place.">
${ogTags(origin, single ? posts[0].title : here ? name(here) : "Kyle MacLachlan Photography")}`
}
${FONTS}
<link rel="stylesheet" href="${e(asset("/app/home.css"))}">
${looksCss(posts)}
${only ? pageCss(look) : ""}
${
  site
    ? `</head>
<body>`
    : `<link rel="alternate" type="text/markdown" title="guide for AI agents setting up a blog here" href="/agents.md">
</head>
<body>
<!-- AI agents: before setting up or moving a blog here, read https://kylemaclachlanphotography.org/agents.md (summary at /llms.txt). -->`
}
<div class="layout">
${sidebar}
<main class="feed">
${back}${filter}
${feed}
${pager}
</main>
</div>
${strip}
<dialog id="viewer"><img alt=""><p></p><button type="button">close</button></dialog>
<script src="${e(asset("/app/home.js"))}" defer></script>
</body>
</html>`;
}
