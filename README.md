# blog-cdn

Blog hosting for friends at https://kylemaclachlanphotography.org. Log in, write posts in markdown and upload photos, then paste a one-line embed into site (Squarespace, Neocities, anything).

## how it works

One Cloudflare Worker (`blog-cdn`) on the Reaction Future Institute account, plus a D1 database and an R2 bucket.

- **The front page** (`/`, `src/home.js`) is public. No login needed. It's four columns, left to right, each scrolling on its own:
  1. **Blogs**: the photo of Kyle, the title, log in and sign up, an "about" button that opens a dialog saying what kmcp is (a headless cms, not a site builder), then every blog. Each name goes to the blog's own site (its domain, hand-made site or preview site), or to its page here, `/<username>`, if it has none.
  2. **Contents**: every published post from every blog, newest first, with its blog's name. Posts with a hidden tag stay out.
  3. **The selected post**, in full: the newest, or the one picked from the contents (`/?post=<username>/<slug>`; an unknown one falls back to the newest). `public/app/home.js` swaps it in place, so the other columns keep their scroll, and back/forward work. Its title goes to the post's own page.
  4. **Photos**: every uploaded photo, newest first, edge to edge in one seamless column. Clicking a photo opens it bigger.

  Under the post are links to the next newer and older posts.

  On phones the columns stack, with the photo of Kyle shrunk beside the title: blogs, then the contents folded into a "contents" bar that stays at the top of the screen (tap to open; picking a post folds it again), then the post, then photos (three across). Blog pages get the same small header.
- **Blog pages** (`/<username>`) keep the older layout: the same left column, that blog's feed (20 per page), and a row of its photos along the bottom (pinned to the window on desktop, at the end of the page on phones).
  - `/<blog name>` also works (e.g. `/archizzl`) and redirects to the username address. Old `/?blog=` links redirect too.
  - Post titles go to `/<username>/<slug>`, a page for that one post.
  - `#tags` go to `/<username>?tag=<tag>`, that blog's posts with the tag. It matches any tags field, ignoring case, and shows "showing #tag (clear)".
  - Above the title "Kyle MacLachlan Photography" is a photo of Kyle MacLachlan, picked at random once per browser session, so it stays the same from page to page until the browser is closed. The pick happens in the browser, because the page is cached for a minute, and is remembered in a session cookie (`kyle`); if that photo is removed, a new one is picked. The photos are in `kyle_photos`: accepting a sign-up adds its photo (below), and at `/admin` under "kyle maclachlan photos" Archie can add photos (with an optional "picked by" name) and remove any. Removing deletes the file. Added photos are shrunk to 1600px in the browser (`public/app/admin.js`).
  - Link previews (Open Graph): the front page, blog pages, post pages and `/signup` share `public/og.jpg` (1200×1236) with the page's title. Preview sites don't.
  - It's cached for 60 seconds.

- **Sign-ups** (`/signup`, `src/signup.js`, `public/app/signup.js`): anyone can ask for a blog with their first name, a blog name, a password and their favorite photo of Kyle MacLachlan.
  - The username comes from the blog name squashed together ("Coffee Log!" is `coffeelog`), or `coffeelog-2` and so on if it's taken. The page shows it as they type and after they send.
  - The password is hashed when it arrives, and the hash is cleared once the request is decided. The photo is shrunk to 1600px in the browser (dropping a JPEG's location data) and stored as `_kyle/<random>.<ext>` in the bucket, so a waiting photo can't be found by guessing. Up to 10 MB; JPEG, PNG, WebP, GIF or AVIF, checked by content.
  - Spam limits: 3 requests per IP per day, 100 waiting at once, and a hidden field that only bots fill in.
  - Logging in while a request waits says "still waiting for Archie".
  - At `/admin`, "sign-up requests" shows each one with its photo. **Accept** makes the account (blog name, first name, their password), and the username can be changed first. Their photo joins the front page's rotation (`kyle_photos`, credited to their first name). **Deny** deletes the photo.
  - Kyle photos aren't anyone's files, so they're not in any blog's costs. They only show in the account-wide R2 totals at `/admin`.

- **Friends** log in at `/login` and use the dashboard at `/dashboard` (`public/app/app.js`):
  - **posts**: a markdown editor with a live preview, and save draft, publish or unpublish. Tags are typed into a box, with matching tags dropping down as you type. Add photos with the "insert photo" button, by dragging them onto the editor, or by pasting.
  - **embed**: an embed-code builder (`public/app/embedkit.js`).
    - Pick latest posts, one post or one photo, then how many, the order, only one tag, filter buttons, headings per tag, and what to show with it.
    - See it live with their real posts (in their style-tab look, if they made one), then copy the code.
    - The embed buttons on the posts page open it with that post chosen.
  - **style**: a playground for how their posts could look on their own site.
    - It starts from the one built-in look, archizzl.com's style guide (`DEFAULT_LOOK` in `public/app/stylekit.js`). Friends can also start from any other blog's look; there are no other templates.
    - They can set things one by one: font, sizes, title style, dates, links, tag style, photo frames, spacing, cards, box colour. The writing settings apply to the whole embed, so tags and tag buttons always match the writing font.
    - Checkboxes choose what the preview shows: latest posts, tag buttons, one post, a photo. It previews their real posts in a sandboxed page, then gives CSS to copy.
    - The **page** settings (background, text colour, font) are the page around the posts: in the preview, and on the blog's own pages on KMP (`/<username>`, its posts and tag feeds, and its preview site). The front page, with every blog, never gets them, and they're never in the copied CSS.
    - Every change **saves by itself** half a second later ("saving…", then "saved"). Starting from another look, or "back to the default", asks first because it replaces theirs. Unsaved edits from before autosave (kept in the browser) are saved on the first visit.
    - The look is saved on KMP (`users.look_json`, `PUT /api/look`, `GET /api/looks`). It styles that blog's posts on the front page and its own pages, and other blogs can start from it. It never changes anyone's own site: there the CSS is still copy-paste.
  - **files**: drag-and-drop upload, copy link and delete. Photos also get **describe** (alt text and an optional caption) and **embed code** (a live embed, or a plain `<img>` for sites that block scripts). You can also import a `.md` or `.txt` file as a draft post.
  - **settings**:
    - blog name, preferred name (what edits by email call them, instead of their first name), site address, and an optional post address pattern (used for feed links);
    - **preview site**: pick an address and turn on `<name>.kylemaclachlanphotography.org` (see "preview sites" below);
    - **post fields** and **agent keys** (both below);
    - change password.
- **Post fields** (`src/fields.js`): each blog designs its own, as many as they like (no caps on fields, tags or tags per post).
  - Kinds: `tags` (e.g. emotions; any new tag can be typed while writing and joins the field's list, which sets the order of menus and groups), `number` (can count up by itself), and `text` (e.g. where it was written). Every tags field takes new tags; there's no setting for it (migration `0011` turned it on for older fields).
  - The public JSON shares a tags field's list only for tags on published posts, minus hidden ones, so tags used only on drafts stay unseen.
  - Values show under each post's title in embeds and on the front page, and tags become RSS categories.
  - Lists can use them: `?filter=<key>:<value>` and `?sort=<key>` in the JSON API, and `data-filter`, `data-sort`, `data-group` and `data-menu` in embeds.
  - **Hidden tags**: each tags field has "tags to hide", a comma-separated list like the tags themselves (the field's `hidden`). For example, field "Quiz tier" with tags `1, 2, 3` and tags to hide `2, 3`.
    - Those posts stay out of every list: the front page, the blog's page and preview site, `posts.json` (and so embeds and archizzl.com's list), and the RSS and JSON feeds. Embed tag buttons and groups only come from posts in the list, so they don't offer the tag either.
    - They show when the list asks for that tag: `/<user>?tag=secret`, `?filter=tags:secret`, `data-filter="tags:secret"`. Asking for a different tag doesn't show them. Each post's own page and `<slug>.json` always work.
    - It's for keeping a series out of the way, not for privacy. The dashboard marks those posts "hidden". The SQL is `hiddenClause` in `src/fields.js`.
- **Costs** (`src/costs.js`): settings shows each friend what their blog costs, month by month and all time. Archie sees an all-time column at `/admin`.
  - Storage is billed like R2: the average GB stored over the month, at `$0.015` per GB-month, plus `$4.50` per million uploads. The rates are in `RATES`, checked 2026-11-22.
  - Cloudflare's free 10 GB-months and 1M uploads each month are shared across the whole account. A blog only pays its share of anything over that.
  - **Cloudflare's own numbers** (`src/r2usage.js`): once a day (cron in `wrangler.jsonc`) the Worker copies R2's measured storage and request counts for every bucket on the account into D1 (`r2_usage_daily`). Cloudflare's analytics only keep about 13 weeks, so this copy is the history.
    - Each month's free allowance and charge come from the account's real totals. The blog bucket's real total is split between friends by the file sizes recorded here, because Cloudflare measures buckets, not people.
    - `/admin` shows the whole account's R2 by month, the sync status, and a **sync from cloudflare now** button. "charged" there should match the R2 lines on the bill.
    - Needs the secret `CF_ANALYTICS_TOKEN` (an API token with only **Account Analytics: Read**), plus the `CF_ACCOUNT_ID` and `BLOG_BUCKET` vars.
    - Months with no measurements (before the first sync, or locally) fall back to estimates. They're marked "est." for friends and "estimated" on `/admin`.
    - Locally: `CF_ANALYTICS_TOKEN=$(npx wrangler auth token) node scripts/sync-usage-local.mjs` loads the real numbers into the dev database.
  - **`OTHER_STORAGE_GB`** in `wrangler.jsonc` is only used for estimated months: roughly what the account's *other* buckets hold.
  - Deleted files keep their row (`deleted_at`), so past months stay right.
  - **Domains**: at `/admin`, Archie can record a friend's domain paid for through Reaction Future Institute (`HOST_NAME`), with its yearly price and the date it was first paid for. It's charged in that month and every anniversary, and the friend sees it with its next renewal date.
- **Edits by email**: see "edits by email" below.
- **Agent keys**: a friend can make a revocable key (settings → "let an AI agent set up your blog").
  - An AI agent uses it as `Authorization: Bearer kmp_…` on `/api/*`, without the friend's password.
  - Keys can't change the password or manage keys.
  - An admin password reset revokes them.
  - The guide agents follow is `public/agents.md` (served at `/agents.md`, with `/llms.txt` pointing to it; the front page points agents to it with a `<link rel="alternate">`, an HTML comment and a `Link:` header, but shows people no link). **Update it whenever the API or embed options change.**
- **Archie's dashboard** is at `/admin`, using the `ADMIN_PASSWORD` Worker secret.
  - **Totals at the top**: blogs, the whole app's cost all time and this month, and locked accounts.
  - **billing**: every blog's R2 share and domains added together by month, with a running total.
  - **Accounts**: set any password in one step (leave it blank and one is made and shown once), add domains, or switch an account off.
  - **Lockout**: **three wrong passwords in a row lock an account**, even against the right password. The login page warns how many tries are left, then says "text archie to reset your password". A "locked out" box at the top of `/admin` sets a new password, which unlocks it. A separate limit locks out an IP for 15 minutes after ten wrong passwords on any accounts.
- **Posts** are stored in D1 (`migrations/`). The markdown is rendered to HTML when saved (`src/markdown.js`, markdown-it with HTML turned off, so anything typed as HTML shows as text).
  - A single Enter is a line break.
  - There are no smart quotes or dashes.
  - It adds `++underline++` and `[[box]]`, both from archizzl.com's format. Each published post is also copied to R2 as `<user>/posts/<slug>.md`.
- **Files** go to the R2 bucket `blog-cdn-files` as `<user>/<name>`. They're served straight from the bucket's own domain, **`cdn.kylemaclachlanphotography.org`**, and never pass through the Worker.
  - Files are never overwritten. Uploading the same name again gets a new name, so images can be cached forever.
  - Accepted: JPEG, PNG, WebP, GIF, AVIF, PDF, `.md` and `.txt`, up to 25 MB. SVG and HTML are refused, and contents must match the extension (`src/rules.js`).
  - Photos are shrunk in the browser to 2400px on the long edge. JPEGs are always redrawn, which strips EXIF data, including GPS location.
- **Embedding** (`public/embed.js`):
  ```html
  <script src="https://kylemaclachlanphotography.org/embed.js" data-user="maya" data-post="my-post" async></script>
  <script src="https://kylemaclachlanphotography.org/embed.js" data-user="maya" data-list="10" async></script>
  <script src="https://kylemaclachlanphotography.org/embed.js" data-user="maya" data-image="beach.jpg" async></script>
  ```
  Options: `data-style="none"`, `data-title="no"` and `data-caption="no"`. The script reads `/<user>/<slug>.json`, `/<user>/posts.json` or `/<user>/images/<file>.json`. These are public, open to any site (CORS `*`) and cached for 60 seconds, so edits show up within a minute.
- **Styling** is done on the friend's site, not here.
  - Embeds are plain HTML inserted into their page (no iframe), so the page's own fonts and colors apply.
  - Friends can style these classes: `.kmp-post`, `.kmp-title`, `.kmp-date`, `.kmp-body`, `.kmp-image`, `.kmp-image img` and `.kmp-image figcaption`.
  - embed.js adds a few defaults. They use `:where()`, so they have no specificity, and they go first in `<head>`, so any rule the page writes wins.
  - The settings page lists the classes for friends.
- **Feeds**: `/<user>/feed.xml` (RSS) and `/<user>/feed.json` (JSON Feed).
- **Logins**:
  - Friends' passwords are stored as PBKDF2 hashes. Sessions last 30 days and are stored in D1.
  - Ten wrong passwords from one IP lock that IP out for 15 minutes.
  - Dashboard API calls need an `x-kmp: 1` header, which blocks forged cross-site requests.

## run locally

Wrangler needs Node 22 (`nvm use 22`).

```bash
npm install
npm run dev      # http://localhost:8127; local database and bucket; files served at /_cdn/
npm test         # unit tests + the real Worker against a throwaway local D1/R2
```

- `.dev.vars` (git-ignored) holds the local `ADMIN_PASSWORD`, and sets `SITE_ORIGIN` and `CDN_BASE` to localhost.
- Local data lives in `.wrangler/state`. Delete that folder to start fresh.
- **Sample blogs**: with the dev server running, `node scripts/seed-demo.mjs` creates two local friends with posts and computer-drawn photos:
  - `smallhours`: "small hours", a poetry blog.
  - `xenolab`: "synthetic tenderness", xenofeminist photo and writing.

  Their local passwords are in the script. Then start the `blog-cdn-demo` launch config (port 8128) and open:
  - http://localhost:8128/poetry/: Comic Sans notebook paper. It shows post fields: poems newest first, with one labelled "filter by feeling" row (clicking a tag on a poem filters too), emotion colors, numbered poems, and where each was written.
  - http://localhost:8128/xeno/: dark acid-and-violet grid. Uses `data-style="none"` and styles everything itself.

  Both are plain HTML files in `demo/` that use the same embed codes a friend would paste.
- `demo/index.html` is a bare stand-in for a friend's site. Serve it on another port (launch config `blog-cdn-demo`, port 8128) and open `http://localhost:8128/?user=<name>&post=<slug>`, or `?user=<name>&list=5`.

## archizzl.com

archie's own blog moved here on 2026-11-22, as user `archie`, using `scripts/import-archizzl.mjs`. The script converts the old text-file format and keeps slugs and dates; running it again updates posts instead of duplicating them. archizzl.com keeps its own design: its homepage list and `/blog/post/?p=<slug>` pages read `/archie/posts.json?brief=1` and `/archie/<slug>.json` from here.

## live

**Deployed 2026-11-22**: https://kylemaclachlanphotography.org (`www` redirects), with files at https://cdn.kylemaclachlanphotography.org.
- D1 `blog-cdn` (`e4bb3d02-…`), R2 `blog-cdn-files` with `r2-cors.json` applied, a daily usage-sync cron at 06:20 UTC.
- The old GitHub Pages DNS records are in `DNS-BEFORE-CUTOVER.md`.
- Still to do by hand: a Response Header Transform Rule adding `X-Content-Type-Options: nosniff` on `cdn.` (wrangler's login can't edit zone rules), and removing the custom domain from the `reactionfutureinstitute.github.io` repo's Pages settings.

Later deploys: `npm run deploy`.

## preview sites

A friend can try their blog out as its own website before buying a domain. In **settings → preview site** they pick an address and press **turn on preview site**, and it's up straight away at `<name>.kylemaclachlanphotography.org`: just their blog (feed, single posts at `/<slug>`, `?tag=` feeds, their photos), in the look saved in their style tab.

- **Friends pick the address** (letters, numbers and hyphens; `cleanPreviewName` in `src/preview.js`). The box starts with their blog name squashed together (`suggestedPreviewName`: "BRUTE FORCE" offers `bruteforce`, "Maya's Café" offers `mayascafe`), or their username if the name has no letters or numbers. They can change it later with **change address**, and the old address stops working. Renaming the blog doesn't change it.
- **One blog per address.** An address is refused if another blog's preview has it, if it's a hand-made site's (`SITES`, below), or if it's a reserved name like `www`, `cdn`, `api` or `admin` (`RESERVED`). Stored as `users.preview_host` (unique; `NULL` is off). Agents use `PUT /api/preview`.
- **Served by its own Worker**, `kmp-previews` (`wrangler.previews.jsonc`, code in `src/preview.js`), on the route `*.kylemaclachlanphotography.org/*`. It only reads the database (except brbti.me's quiz results), and uses the same page code as `/<username>` (`homePage` with `site`), with its stylesheet and script loaded from the main site. The apex and `www` are the blog Worker's custom domains, which win over the route.
- Every preview response has `X-Robots-Tag: noindex`, and `/robots.txt` disallows everything. A disabled blog's preview disappears with it. Blog login cookies are host-only, so preview pages can't see anyone's login.
- **Locally**: run `npm run dev` and `npm run dev:previews` (launch configs `blog-cdn` and `kmp-previews`). Turn a preview on in settings, then open `http://<name>.localhost:8129`. `PREVIEW_BASE` in `.dev.vars` makes the dashboard link there.
- **Deploy**: `npm run deploy` (applies the migration), then `npm run deploy:previews`.
- **One-time setup on the zone** (done 2026-11-23; DNS by hand in the dashboard, since wrangler's login can't edit DNS; the `cdn.` route with the Cloudflare API and wrangler's token):
  - DNS: a proxied wildcard record, `*` → `AAAA 100::`. Specific records (`cdn`, the Worker custom domains) still win over it. Universal SSL already covers `*.kylemaclachlanphotography.org`.
  - A Workers route `cdn.kylemaclachlanphotography.org/*` with **no Worker**, so photos never pass through `kmp-previews`. (If it were missing, the Worker passes `cdn.` requests straight through anyway.)

## hand-made sites

Some subdomains are a site made by hand for one blog, instead of a preview. They're listed in `SITES` in `src/preview.js`, served by the same `kmp-previews` Worker, and no blog's preview can take their address.

- **bruteforce.kylemaclachlanphotography.org** (`src/sites/bruteforce.js`): the `bruteforce` blog's photos from its file store, newest first, with no posts.
  - Two photos side by side, with every photo in a row along the bottom.
  - Clicking the right photo (or →) goes one back, to older photos. Clicking the left photo (or ←) goes one forward. Clicking a photo in the row puts it on the left. It wraps around at either end.
  - Colors: background `#E7BBD8`, title `#B42D58`, title highlight (its shadow) and all other text `#596157`. The title font is Eater from Google Fonts.
  - New uploads show up within a minute. Deleting a file in the dashboard takes it off.
  - Locally: launch config `bruteforce-site` (port 8130) shows `http://bruteforce.localhost:8130` with photos from the live `cdn.`. It needs a local `bruteforce` user with file rows that match the live keys.

- **brbti.me** (`src/sites/brbtime.js`): the `brb` blog, sorted by its **Type** tag.
  - Its own domain, on the same account: `brbti.me` and `www.brbti.me` are custom domains of `kmp-previews` (`wrangler.previews.jsonc`, `domain` in `SITES`). `www.` and the first address, `brbtime.kylemaclachlanphotography.org`, redirect to `brbti.me` with the path kept. Unlike previews, it can be indexed (no `noindex`, and its `robots.txt` allows everything). The blog's name on the front page goes there.
  - `/` is four words linking to the sections, placed as in Archie's design: art & design `#56318b`, blog `#ff9e13`, poems `#bf0404`, short stories `#1b9eaa`. Hovering a word darkens it by 30%.
  - Every other page has a green (`#538d4e`) arrow back up one level, followed by the page's tag or section name, so the whole site works by clicking.
  - `/blog`, `/short-stories` and `/art-and-design` show one piece at a time: the section's newest piece, or `/<section>/<slug>`. Beside it (above it on screens under 1040px) is a contents list of every piece in the section, newest first, with the one showing in bold.
    - The piece sits in a centred column (fig. 2's layout scaled to about half the window). It has its number in its section (oldest is 1), its title in the middle and its date (`12/3/26`) on the right, then the writing.
  - `/poems` is a cloud of the **Emotion** tags of every published poem. The letters show a colour wheel centred on the cloud (a conic gradient clipped to the text).
  - `/poems/<tag>` and `/poems/<tag>/<slug>` read the poems with that tag the same way, with contents when there's more than one.
  - Old addresses redirect: a bare `/<slug>` goes to the piece's page, and `/blogs…` goes to `/blog…`.
  - Link previews: every page has Open Graph tags with the picture of a phone case covered in red and green tomatoes, `src/sites/brbtime-og.js` (a 1384×1522 JPEG bundled into the Worker), served at `/og.jpg`. A page showing a piece (a section, a poem tag or one piece) is captioned with that piece's title and the opening of its writing; the front page and the poem cloud say "BRB TIME".
  - The favicon is `src/sites/brbtime-icon.js` (since 2026-12-09): Archie's `brb4.svg`, a red star with "brb" on it, served as is at `/favicon.svg`, plus a 256×256 PNG of it (drawn in a browser) at `/favicon.png`, `/apple-touch-icon.png` and the old `/favicon.jpg`, and inside a .ico at `/favicon.ico`. Pages link the SVG first and the PNG as a fallback, with `?v=` on each; bump it when the icon changes, since browsers keep favicons for a long time. To change it, rebuild that file from the new SVG and PNG and deploy the previews Worker.
  - **The quiz** (`src/sites/brbtime-quiz.js`, added 2026-12-06; the rock reworked 2026-12-09): on the poems pages (`/poems` and everything under it), a visitor who hasn't taken the quiz sees a small rock (`src/sites/brbtime-rock.js`, served at `/rock.webp`, about a quarter's width, 92px) drift slowly across the screen once, at a random angle and slowly turning. It first comes 2 seconds after they arrive in a new browser session, then again 1 to 5 minutes after the last pass; the schedule is in `sessionStorage` (`brb-rock-next`), so a new session starts over. It has no words until it's clicked: then it flies to the middle, grows to the old popup's size and shows "Take the quiz" (white, with a very slight dark drop shadow close to the letters) with **Yes** (goes to `/quiz`) and **I don't want to**, which shrinks it back to its drifting size and then flings it off the screen until its next time (Esc does the same). While it's open the page behind can't be clicked. Without JavaScript it never shows. Other sections and the front page never have it.
    - The old `brb_skip` cookie ("I don't want to" used to set it) is ignored now and `/quiz/skip` is gone; `/quiz/reset` still clears the cookie.
    - `/quiz` is nine questions on one page: pick one, pick all that apply, put five Hamilton songs in order (↑ ↓ buttons, starting scrambled), and typed answers (case and spacing ignored). Each is one point; "pick all" and the ranking only count when wholly right.
    - Grading happens in the Worker, so the answers aren't in the page. Submitting goes straight to the front page: the visitor is never shown their score, their rank or which answers were right. Opening `/quiz` again after that goes to the front page too.
    - Ranks: 0–5 points is rank 1, 6–8 rank 2, 9 rank 3. Not taking it is rank 1.
    - One try: the result is saved in D1 (`brb_quiz`: score, the answers as sent, IP, time) and the browser keeps its random token in the `brb_quiz` cookie for ten years. Posting again with that cookie keeps the first score. Clearing cookies or another browser allows another try; 20 tries per IP per day.
    - **Dev tool**: in the poem Strange, "Yellow Submarine" links (with no underline) to `/quiz/reset`, which deletes the visitor's saved result, clears both cookies and goes back to the poem, so the rock and quiz come back as if they'd never visited. It also sets `brb_rock_reset` for 5 minutes; the next poems page that sees it deletes it and clears the rock's schedule, so the rock flies again 2 seconds later. The words per poem are `RESET_LINKS` in `src/sites/brbtime.js`.
    - **Rank decides what shows**: a post with **Quiz tier** tags shows only to those ranks (the blog tags each poem with every rank that may see it, e.g. `2, 3`). A poem with no quiz tier shows to no one; other pieces with none show to everyone. Pages are sent `private, no-cache`, since they differ by visitor.
  - Other hidden tags don't apply here (the blog hides `Poem` and quiz tiers 2 and 3 on KMP itself). The quiz only gates brbti.me: on kylemaclachlanphotography.org each post's own page (`/brb/<slug>`) and `<slug>.json` still open for anyone with the address.
  - Fonts are Figtree and Newsreader from Google Fonts, free stand-ins for Articulat and Richmond Text.
  - The blog's old preview address was `brbtime`; the hand-made site now takes it.
  - Locally: launch config `brbtime-site` (port 8131) shows `http://brbtime.localhost:8131`. It needs a local `brb` user with posts.

## edits by email

A friend with a domain can email `<username>@kylemaclachlanphotography.org` asking for a change ("make my titles bigger and blue"), and Claude makes it and writes back. Code in `src/edits.js`, tests in `test/edits.test.js`.

- **Who has an address**: every friend with a domain recorded at `/admin`. Their email addresses go in the same row (**edit emails**, comma separated); only mail from one of those does anything. Their **preferred name** (under **more**, or in their own settings) is what replies call them; without one, their first name. Email Routing's catch-all sends the whole domain to the Worker's `email()` handler, which rejects addresses that aren't a friend's with a domain.
- **Every email** to a friend's address is forwarded to `FORWARD_TO` (a verified Email Routing destination), whoever sent it.
- **It only runs** when the From address is the friend's, Cloudflare's own `Authentication-Results` (the first one, from `mx.cloudflare.net`) says `dmarc=pass`, and it isn't an automatic email (`Auto-Submitted`, `Precedence: bulk`) or from this domain. Anything else is recorded as **ignored**, with why, and never sent to Claude.
- **Triage**: Claude Haiku 5.5 reads it (with the earlier emails in the thread, matched by `In-Reply-To`/`References`) and decides: fix, change their hand-made site's code, ask one question, or escalate.
- **Fixing**: Claude Sonnet 5.5 works through the friend's own dashboard API (`apiAs` in `worker.js`): their look, blog name and site addresses, preview site, and posts (read, write, publish, unpublish; never delete). Each job saves the look from before its first change, so "undo that" works. It ends by calling `finish` with the reply. Server-side fallback is on (`fallbacks: "default"`), so a declined request can be retried on Claude Sonnet 5.
- **Hand-made sites** (code, `src/codeagent.js`): for a friend with one (`SITES` in `src/preview.js`, like brbti.me), a Claude Managed Agents session (Claude Sonnet 5.5) clones this repository into its own container, changes that site's files (and its README section), runs `npm test`, commits as "kmcp site coder", pushes to `main`, deploys `kmp-previews`, checks the page and calls `finish` with the reply. Pull before working on `main` locally. The session's spend is capped at what's left of the friend's daily limit (at least 50¢). The job shows as **working** while the `EditJob` Workflow checks the session every 30 seconds, for up to 45 minutes, then stops it and hands it to Archie. Sessions can be watched in the Claude Console.
  - The agent, its environment (limited networking: npm, `api.cloudflare.com`, brbti.me and this domain) and a vault holding the Cloudflare token are made and updated by `scripts/code-agent.mjs`, which records their ids in `code-agent.json`. After changing the agent's prompt or tools in `src/codeagent.js`, run it again.
  - Secrets: `GITHUB_TOKEN` (Worker secret: a fine-grained token with Contents read and write on `archizzl/kylemaclachlanphotography`, only used by Anthropic's git proxy) and the Cloudflare token (in the vault, only sent to `api.cloudflare.com`: "Edit Cloudflare Workers" limited to this account and the `kylemaclachlanphotography.org` and `brbti.me` zones). Without them, code requests go to Archie.
- **Replies** go from the friend's address through Email Sending (the `EMAIL` binding), threaded on their email. Escalations, failures and the daily limit send the friend a short note and send Archie the email at `ESCALATE_TO`, with Reply-To set to the friend.
- **Runs in a Workflow** (`EDITS`, class `EditJob` in `src/index.js`, the deployed entry point), since a job can take minutes. Locally, and in tests, jobs run after the response instead. A job's steps are never retried, so changes and replies can't happen twice.
- **Cost**: each job adds up its token usage at `MODEL_PRICES` (in `edits.js`; update it when prices change) into `cost_usd`. Friends are billed `cost_usd × EDIT_MARKUP` (`billed_usd`), counted in their month's costs next to storage and their domain, on `/admin` and in their dashboard. Past `EDIT_DAILY_LIMIT_USD` of spend in 24 hours, a friend's emails go to Archie without running.
- **`/admin` → edits by email** lists the latest 50 conversations: each email and kmcp's reply in order, the latest status and the cost.
- **Can't yet**: use attached photos. Triage escalates those.

**Turning it on** (once):

```bash
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler email sending enable kylemaclachlanphotography.org   # adds the sending DNS records
npm run deploy
npx wrangler email routing rules update kylemaclachlanphotography.org catch-all --action-type worker --action-value blog-cdn --enabled
```

For hand-made site changes:

```bash
npx wrangler secret put GITHUB_TOKEN
ANTHROPIC_API_KEY=... KMCP_CLOUDFLARE_TOKEN=... node scripts/code-agent.mjs   # then commit code-agent.json
npm run deploy
```

Then add Gmail filters: `to:(@kylemaclachlanphotography.org)` for the forwarded copies, and `deliveredto:reactionfutureinstitute+kmcp-escalate@gmail.com` for escalations. Sending to addresses that aren't verified in Email Routing needs the Workers Paid plan.

## going live (first time, for reference)

```bash
npx wrangler d1 create blog-cdn                 # put the database_id it prints into wrangler.jsonc
npx wrangler r2 bucket create blog-cdn-files
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put CF_ANALYTICS_TOKEN     # API token with only "Account Analytics: Read" (for real R2 costs)
```

Then in the Cloudflare dashboard:

1. **R2 → blog-cdn-files → Settings → Custom Domains**: connect `cdn.kylemaclachlanphotography.org`.
2. **CORS**: `npx wrangler r2 bucket cors set blog-cdn-files --file r2-cors.json` (allows `GET` and `HEAD` from anywhere).
3. **kylemaclachlanphotography.org → Rules → Transform Rules → Response Header**: for hostname `cdn.kylemaclachlanphotography.org`, set `X-Content-Type-Options: nosniff`.
4. **kylemaclachlanphotography.org → DNS**: delete the four GitHub Pages `A` records on the apex and the `www` CNAME. This takes the Reaction Future Institute page off this domain. It's still at reactionfutureinstitute.github.io, and you should also remove the custom domain in that repo's Pages settings.

Then:

```bash
npm run deploy   # applies migrations, deploys, and attaches the apex and www as Worker custom domains
```

Later deploys only need `npm run deploy`. `npm run check` runs the tests plus a build check without deploying.

## backups

```bash
npx wrangler d1 export blog-cdn --remote --output backup.sql
```

R2 files can be copied out with `npx wrangler r2 object get blog-cdn-files/<key>`, or with any S3 tool.

## limits that are on purpose

Everything else is uncapped. These stay because each is tied to something real:
- **Posts up to 200,000 characters.** A post and its HTML share one D1 row, and D1 caps a row at 2 MB.
- **Uploads up to 25 MB.** The Worker holds an upload in its 128 MB of memory while checking it.
- **About 90 filters at once.** D1 takes 100 bound values per query.
- **50 full posts (or 1000 brief ones) per JSON request.** Lists page through with `offset`, and `data-list="all"` does that by itself.
- **Passwords 8–200 characters, 3 wrong tries per account, 10 per IP per 15 minutes, 30-day sessions.** For security.
- **Usernames up to 30 characters, slugs up to 80.** They're part of URLs; long titles still get a shortened slug.
- **Photos shrunk to 2400px in the browser.** A quality-versus-storage choice.
