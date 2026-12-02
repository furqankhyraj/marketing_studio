<p align="center">
  <img src="assets/readme/hero.png" alt="Social MCP Studio: your marketing team, running on your laptop" width="100%">
</p>

<h1 align="center">Social MCP Studio</h1>

<p align="center"><b>A free, open-source, local-first marketing engine that AI agents drive through the Model Context Protocol (MCP).</b><br>
Stop renting five SaaS tools. Run the whole pipeline on your own laptop: research → strategy → scripts → rendered reels, posts and pins → approval → publishing.</p>

<p align="center">
  <img src="https://img.shields.io/badge/License-MIT-green" alt="MIT">
  <img src="https://img.shields.io/badge/MCP-78%20tools-6E56CF" alt="MCP tools">
  <img src="https://img.shields.io/badge/runs-100%25%20local-success" alt="Local">
  <img src="https://img.shields.io/badge/Node-24-339933?logo=node.js&logoColor=white" alt="Node 24">
  <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Remotion-4-0B84F3" alt="Remotion">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19">
</p>

---

## Why this exists

Most small brands don't lose because of bad ideas. They lose because consistency is expensive: a caption tool here, a design tool there, a video editor, a voiceover subscription, a scheduler, a research tool, and none of it talks to an AI agent properly. The bill is a few hundred dollars a month, and you still do the stitching by hand.

Social MCP Studio collapses that stack into **one engine you own**, with an **agent-native interface** so Claude can run it for you.

| Instead of paying for… | You get, for free, on your machine |
|---|---|
| A captions / voiceover subscription | Kokoro and Piper neural voices + whisper.cpp word-timed captions, offline |
| A video template tool | 15 Remotion reel styles, 9 caption styles, 6 HTML motion templates, Persian/Islamic art design system |
| A competitor-intelligence tool | A research engine that reads the Meta, Google and TikTok ad libraries and writes a 30-day strategy |
| A scheduler + DM automation | Best-time scheduling, keyword comment → reply + DM, Pinterest queue |
| A "chat with AI about marketing" add-on | 78 typed **MCP tools** so the agent *does* the work, with hard human-approval rails |
| Your brand data on someone's server | SQLite in a folder you own; your own Claude key or subscription |

> The aim is simple: help people market their work well without paying third parties every month.

---

## How a post is born

<p align="center"><img src="assets/readme/pipeline.png" alt="Pipeline: Brand Brain, Research, Plan, Render, Approve, Publish" width="100%"></p>

1. **Brand Brain** — paste a website, Etsy shop or Play Store link. Claude builds a structured brand model: voice, colours, pillars, CTAs, keywords, competitors, claims to avoid, best posting times. Every writer in the system reads it.
2. **Market research** — finds real competitors, pulls every ad they run (count, run-time, hooks, offers, CTAs, the longest-running "winners"), compares cadence, and writes a strategy: positioning, messaging, 30-day content plan, ad concepts, SEO keywords, quick wins, KPIs. One click applies it to the Brand Brain.
3. **Plan** — Autopilot keeps the next 7 days full against your weekly target, rotating pillars, formats and occasions (Eid, Black Friday, Christmas…).
4. **Render** — reels, image posts, carousels, stories and Pinterest pins with local voiceover, word-timed captions, music mastered to -14 LUFS and your brand design. English, Urdu (Nastaliq), Roman Urdu and Arabic (Naskh).
5. **Approve** — swipe through finished posts; ask for changes in plain words ("shorter hook, warmer colours").
6. **Publish & grow** — posts go out at best times; keyword comments get a reply and your link by DM; pins are published by an agent.

---

## See it

<table>
  <tr>
    <td width="50%"><img src="assets/readme/dashboard-home.png" alt="Home: today's digest per brand"><br><sub><b>Home</b> — a daily digest per brand: made today, waiting for your yes, scheduled, upcoming occasions.</sub></td>
    <td width="50%"><img src="assets/readme/approve.png" alt="Approve: swipe through rendered posts"><br><sub><b>Approve</b> — swipe right to approve, left to request a change. Arrow keys work too.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="assets/readme/research.png" alt="Market research page"><br><sub><b>Market research</b> — competitors, their ads, and a strategy you can apply to the brand.</sub></td>
    <td width="50%"><img src="assets/readme/brand-brain.png" alt="Brand Brain page"><br><sub><b>Brand Brain</b> — everything the AI knows about the brand, editable.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="assets/readme/calendar.png" alt="Calendar"><br><sub><b>Calendar</b> — drag a post to another day to reschedule it.</sub></td>
    <td width="50%"><img src="assets/readme/sample-pins.jpg" alt="Pinterest pin designs"><br><sub><b>Pinterest pins</b> — fresh 2:3 designs generated from listings and reels.</sub></td>
  </tr>
</table>

<p align="center">
  <img src="assets/readme/sample-persian-reels.jpg" alt="Persian-art reel frames" width="100%"><br>
  <sub>Reel frames in the <b>Persian Tile</b> style: Isfahan iwan, muqarnas, foil text, lanterns. Urdu and Arabic shown with the correct scripts.</sub>
</p>

<p align="center">
  <img src="assets/readme/sample-feed-posts.jpg" alt="Image post designs" width="100%"><br>
  <sub>4:5 image posts: tips, quotes, spotlights and offers in the brand's palette.</sub>
</p>

---

## Setup guide (no technical background needed)

You need a Windows, Mac or Linux computer with about 4 GB of free disk space and an internet connection for the setup. No graphics card required. Budget 15–20 minutes the first time.

### 1. Install Node.js

Node.js is the free runtime the app runs on.

1. Go to **https://nodejs.org** and click the big **Download Node.js (LTS)** button.
2. Run the installer. Keep every default and click **Next** until it finishes.
3. Close any terminal windows that were open before the install.

### 2. Get the project

**Easiest:** click the green **Code** button at the top of this page → **Download ZIP**. Unzip it somewhere easy to find, for example `Documents\marketing_studio`.

**If you have Git:** `git clone https://github.com/furqankhyraj/marketing_studio.git`

### 3. Open a terminal in that folder

- **Windows:** open the folder in File Explorer, click the address bar at the top, type `cmd` and press **Enter**. A black window opens, already inside the folder.
- **Mac:** right-click the folder in Finder → **New Terminal at Folder** (or open Terminal and type `cd ` then drag the folder in).

### 4. Install everything (once)

Type this and press Enter:

```bash
npm run setup
```

It installs all packages (a few minutes). Wait until you see `All packages installed`. This step only runs once. The voice and caption models (a few hundred MB) download by themselves the first time a post is rendered, so the very first render takes longer.

### 5. Start the app

```bash
npm start
```

Leave this window open while you use the app; it is the engine. Then open your browser at **http://localhost:5173**.

To stop the app, go back to that window and press **Ctrl + C**. To start it again later, repeat step 3 and `npm start`.

### 6. Add your first brand

Click **New brand**, paste your website, Etsy shop or Play Store link, and wait a minute while the Brand Brain is built. Open **Brand Brain** and correct anything the AI got wrong; it's used for every post.

### 7. Connect Claude (for writing and research)

Open **Settings** in the app. Pick one:

- **Claude subscription (no extra cost if you already pay for Claude Pro/Max).** Install Claude Code once (`npm install -g @anthropic-ai/claude-code`), run `claude setup-token` in a terminal, copy the token it prints and paste it into *Settings → Claude subscription token*. Click **Test Claude**.
- **Anthropic API key** (pay as you go) from https://console.anthropic.com, pasted into *Settings → Anthropic API key*.

Without either, the app still renders everything; it just uses simpler built-in rules instead of Claude for writing.

### 8. Optional connections

| What | Where | Why |
|---|---|---|
| Instagram | **Instagram** page → connect | publishing, comments → DMs, insights |
| Etsy | Settings → Etsy (free seller app key) | import your whole shop |
| Pexels / Pixabay | Settings → Media (free keys) | stock b-roll for brands without media |
| Apify | Settings → Research (optional) | automates ad-library scraping; without it, Claude gathers the ads itself |

#### Connecting Instagram: which method?

Meta has two "API setup" tabs, and Studio supports both. You pick the method per brand on the **Instagram** page.

- **Instagram Login** (graph.instagram.com) is for older Meta apps that still show "API setup with Instagram login". Put the Instagram App ID and Secret in Settings, then click **Connect with Instagram**.
- **Unified login** (graph.facebook.com, Facebook Login for Business) is the only option for Meta apps created recently. Those apps show "API setup with Instagram login is not available for newer apps". Follow the steps below.

**Unified login: what to do on Meta's side.** You need a **business portfolio** (Meta Business Suite) that owns both the app and the Instagram professional account. A Facebook Page isn't required.

1. **App.** In the Meta App Dashboard, open your app (it must be owned by the business portfolio). Add the use case *Manage messaging & content on Instagram* → **API setup with Unified login**.
2. **Instagram account in the business.** In Business settings → Accounts → Instagram accounts, add the Instagram professional account if it isn't there yet. If you also use a Facebook Page, link it under Pages.
3. **System user.** In Business settings → Users → **System users**, click **Add**, give it a name and the role *Admin* or *Employee*. Standard access allows one of each.
4. **Assign assets** to the system user:
   - the **app**, with *Manage app* (full control)
   - the **Instagram account**, with content, comments and messages access
5. **Generate the token.** Click the system user → **Generate token**, then:
   - choose the app
   - set the expiry: *Never* for a token that doesn't expire, or 60 days if you prefer a token that needs replacing
   - tick `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments` and `instagram_manage_messages`
   - optionally add `instagram_manage_insights` for richer research data. Ads tools use `ads_read` and `ads_management`.

   Copy the token. Meta shows it only once.
6. **Connect in Studio.** On the **Instagram** page, choose *Unified login (Facebook)*. Paste the token under **Or paste a system-user token** and click **Save token**. Paste it into Studio only, never into a chat with an assistant. Studio finds the Instagram account the token can reach (`/me/assigned_instagram_accounts`, or a linked Page). If the token reaches several accounts, enter the IG user id.

**Optional: a login button instead of pasting.** In the App Dashboard → Facebook Login for Business → **Configurations**:
- Create one with *System-user access token*, the expiry and the permissions above.
- Add the **OAuth redirect URL** shown in Studio's Settings (`SERVER_URL` + `/api/instagram/callback`) under Valid OAuth Redirect URIs.
- In Studio → Settings → Instagram app → *Unified login*, enter the Meta **App ID**, **App Secret** and **Configuration ID**. **Log in with Facebook** then works on the Instagram page.

Once the App Secret is saved, Studio signs every graph.facebook.com call with `appsecret_proof`, so you can switch on "Require App Secret" in the app's advanced settings. System-user tokens set to *Never* don't need refreshing. Other Unified-login tokens can't be refreshed by Studio, so the server log warns 10 days before they expire. Meta doc links are in the header of `server/src/igauth.ts`. Server env equivalents: `FB_APP_ID`, `FB_APP_SECRET`, `FB_CONFIG_ID`.

### 9. Let Claude drive it (optional)

- **Claude Desktop:** fully quit Claude (tray icon → Quit), run `npm run claude:add` in the terminal, reopen Claude. The Studio tools appear in every chat.
- **Claude Code:** run `npm run mcp:config` and paste the printed command.

Then just ask: *"Plan next week for my brand, 3 reels and 2 image posts, and show me when they're rendered."* Nothing is published until you approve it.

### If something goes wrong

| Symptom | Fix |
|---|---|
| `'npm' is not recognized` | Node.js isn't installed or the terminal was open before the install. Install Node, then open a **new** terminal. |
| `npm run setup` stops with a red error | Check your internet connection and run it again; it resumes where it stopped. |
| The page at localhost:5173 doesn't load | The `npm start` window must stay open. Look at it for a red error line. |
| First render is very slow | Normal: the first render after a start warms up the engine (a 20 s reel takes 3–4 minutes on a laptop CPU afterwards). |
| Windows SmartScreen / Defender prompt | Allow Node.js; it's the app's own engine listening on your computer only. |
| Something else | Open an issue on this repository with the red text from the terminal. |

**Updating:** download the ZIP again (or `git pull`), then run `npm run setup` once more. Your data stays in the `data/` folder.

---

## MCP: drive it from Claude

The `mcp/` package is a **Model Context Protocol** server exposing 78 tools, guided prompts and resources. Claude reads the Brand Brain, plans, creates, waits for renders, inspects results, requests changes and reports back, while hard rules stop it from approving or publishing anything without your explicit say-so in the conversation.

| Domain | Tools |
|---|---|
| Brand & strategy | `list_brands` `create_brand` `get_brand` `analyze_brand` `update_brand_brain` `run_audit` `get_latest_audit` `plan_content` `suggest_hooks` `apply_hook` `score_hook` `list_hook_formulas` `lint_copy` `list_occasions` |
| Market research | `research_start` `research_status` `research_report` `research_add_findings` `research_rank_reels` `research_top_reels` `research_apply` |
| Content creation | `create_reel` `create_html_reel` `create_reel_from_html_template` `create_image_post` `update_image_post` `create_carousel` `create_story` `render_cover` `request_change` `update_post` `wait_for_render` `get_post` `list_posts` `delete_post` |
| Clips | `clips_start_job` `clips_job_status` `clips_make_custom` |
| Media & audio | `list_assets` `upload_asset` `search_stock` `add_stock_asset` `list_styles` `list_html_templates` `list_voices` `list_music` `set_post_music` `generate_alt_text` |
| Autopilot & calendar | `get_autopilot` `set_autopilot` `run_autopilot` `autopilot_digest` `get_calendar` |
| Publishing & growth | `approve_post` `publish_now` `preview_publish` `connect_instagram_url` `instagram_insights` `set_growth_options` `create_automation` `list_automations` `delete_automation` `get_comment_log` |
| Etsy & Play Store | `etsy_import` `etsy_list_listings` `etsy_add_listing` `etsy_create_posts` `playstore_import` `playstore_get` |
| Pinterest | `pinterest_settings` `pinterest_status` `pinterest_generate` `pinterest_queue` `pinterest_update_pin` `pinterest_claim_next` `pinterest_mark_published` `pinterest_mark_failed` `pinterest_release` |

Prompts: `pinterest_publisher`, course/academy and product-shop playbooks. Resources: `social-mcp://guides/reelspec`, `social-mcp://styles`, `social-mcp://guides/hyperframes`.

**Safety rails baked into the server**

- Nothing is approved, scheduled or published without a human decision; `publish_now` requires an explicit `userConfirmed` flag and the MCP instructions forbid calling it on the agent's own initiative.
- **Approval is tied to the exact post.** It covers the words, media, account and time that were approved. Any edit after approval, by any tool or agent, sends the post back to "needs review"; a change request does the same after its re-render.
- **Comment → DM automations need their own approval.** The MCP tool refuses to create one unless the user has seen the exact reply and DM wording and said yes.
- **Visible action history.** Every state change (created, edited, approved, change requested, rescheduled, published, deleted, automation created) is recorded with who caused it: `dashboard`, `claude-mcp` or `system`. It's shown on each post and available at `GET /api/posts/:id/events` and `GET /api/brands/:id/events`.
- No credentials pass through the agent: Instagram is connected via an OAuth URL the user opens; tokens live in the local SQLite only.
- Competitor pages and ads enter the research step as quoted data; the strategy they produce only reaches the Brand Brain when a human clicks "apply".
- Pins are handed out on a 30-minute lease and must be reported back (published / failed / released), so no item is lost between agents.

### Multi-agent workflows

| Agent | Role | Runs |
|---|---|---|
| **Daily content agent** | Reads the digest → runs autopilot → imports new listings → tops up pins → QA on new posts → morning summary | Scheduled, 08:00 |
| **Pinterest publisher** | Claims due pins, publishes them in a browser, reports URLs | Scheduled, 5× daily |
| **Research agent** | Runs or refreshes competitor research, browses the ad libraries, applies the strategy | Weekly / on demand |
| **Human** | Approves, edits via chat, sets targets | Dashboard |

All of them use the same tools; leases, revisions and approval states keep them from stepping on each other.

---

## Run it on a server (hosted Studio + render PC)

The Studio runs fine on one PC. Hosting it adds what a PC cannot give: posts publish while the PC is off, comment replies run all day, and Claude can reach the tools from any machine.

Rendering video is heavy, so the hosted Studio does none of it. It keeps posts, the schedule, publishing and the MCP endpoint. A PC with the render engines pulls render jobs from it, renders, and uploads the result. If the PC is off, jobs wait in the queue.

**On the server** (any Docker host; a `Dockerfile` is included, about 1 CPU and 1 GB is enough):

| Variable | Purpose |
|---|---|
| `STUDIO_ROLE=cloud` | Hosted mode. Set by the Dockerfile. |
| `SERVER_URL`, `WEB_URL` | The public https address, for example `https://studio.example.com`. Both the same. |
| `STUDIO_PASSWORD` | The owner's first password, 10+ characters. The owner signs in as `owner` (or `STUDIO_OWNER_LOGIN`) and can change it in the app. |
| `STUDIO_API_TOKEN` | The owner's bearer token for the MCP endpoint and API clients, 24+ characters. |
| `STUDIO_WORKER_TOKEN` | Bearer token for the render PC, 24+ characters. It only opens the render queue. |
| `DATA_DIR=/data` | Mount a persistent volume here. |

The server refuses to start without the password and tokens. Everything except `/files` (the media Instagram downloads) needs a login or a token.

**Several people, separate workspaces.** The owner adds people under Settings → People. Each person signs in as themself and only sees their own brands, posts, connected Instagram accounts, research and chats; the owner does not see theirs either. Everyone can create personal tokens for the MCP endpoint, which reach only their own workspace. Server settings, storage and the AI key stay with the owner, and everyone shares that key and the render machines. Media files under `/files` are served by unguessable address without a login, because Instagram has to download them.

**On the render PC**, start the Studio as usual with two extra variables: `CLOUD_URL` (the server address) and `CLOUD_WORKER_TOKEN`. That PC then renders for the server and stops scheduling, publishing and replying by itself, so the two never post the same thing twice. Windows and macOS both work, and several machines can render for one server: each job goes to whichever asks first. Urdu and Arabic narration needs Piper, which installs itself on Windows only, so those jobs wait for a Windows machine.

**Move an existing Studio to the server** once: set `STUDIO_ALLOW_IMPORT=1` on the server, stop the local Studio, run `node scripts/push-to-cloud.mjs` with the same two variables, then remove `STUDIO_ALLOW_IMPORT`.

**Claude, from anywhere.** The server exposes the same MCP tools over HTTP at `/mcp` with the API token as a bearer header. The local stdio server also works against a hosted Studio: set `SOCIAL_MCP_API` to the server address and `SOCIAL_MCP_TOKEN` to the API token.

**Disk space.** As soon as Instagram confirms a post, Studio deletes that post's rendered files from the server and keeps only a 400 px thumbnail; the caption and the Instagram link stay with the post. For an as-is post it also deletes the uploaded originals. Media that another unpublished post, an automation, a pin or an Etsy listing still uses is kept, as are the rendered files while Pinterest may still make a pin from the post. Failed posts are never touched. Settings → Storage turns this off (`cleanupAfterPublish`, on by default). Brand-library photos used inside template reels stay. Anything left over is covered by the older rule: a published post's video is deleted 30 days after it goes live (Settings → Storage changes the number; 0 keeps everything). Every cleanup is logged in the post's history and the server log.

Not hosted yet, still PC-only: HTML template reels, stock search, cover re-renders, Pinterest pin images and clips cut from long videos.

## Architecture

```mermaid
flowchart LR
  subgraph Agents["AI agents (MCP clients)"]
    CD[Claude Desktop]
    CC[Claude Code]
    X[Any MCP client]
  end
  MCP["mcp/ · MCP server (stdio)\n73 tools · prompts · resources"]
  API["server/ · Express 5 API :4300\nSQLite · workers · scheduler"]
  WEB["web/ · React 19 dashboard :5173"]
  R["renderer/ · Remotion 4\nreels · images · pins · clips"]
  H["hyperframes/ · HTML+GSAP reels"]
  V["voice/ · Kokoro · Piper · whisper.cpp"]
  LLM["LLM · Anthropic API\nor Claude subscription (CLI)"]
  EXT["Instagram Graph · Etsy v3 · Play Store\nMeta/Google/TikTok ad libraries · Apify (optional)"]

  CD & CC & X --> MCP --> API
  WEB --> API
  API --> R & H & V & LLM & EXT
```

- **Agent-native by construction.** The dashboard and the MCP server consume the same HTTP API; nothing is UI-only. Anything a human can click, an agent can call.
- **Typed contracts.** `shared/types.ts` is the single source of truth for every spec (ReelSpec, ImageSpec, PinImageSpec, ResearchReport…) shared by server, renderer, MCP and web.
- **Queues and workers in-process.** Render, voice, research and publish workers run inside the server with priorities (clip jobs yield to normal reels), leases and retries.
- **LLM abstraction.** One `askJson()` boundary, backed by the Anthropic API *or* your Claude Code subscription (the server spawns the `claude` CLI with an OAuth token). Selectable in Settings.
- **Independent packages.** Each folder is its own npm package; the renderer and voice packages are reusable standalone.

| Folder | Stack | Responsibility |
|---|---|---|
| `server/` | Express 5, `node:sqlite`, TypeScript | API, Brand Brain, planner, autopilot, research pipeline, render/voice/publish workers, scheduler, Instagram, Etsy, Play Store, Pinterest queue, chat agent |
| `renderer/` | Remotion 4, React | Reels, image posts, pins, carousels, stories, clip reels, Persian art components |
| `hyperframes/` | HTML + GSAP, Chromium | Template and free-form HTML reels |
| `voice/` | Kokoro, Piper, whisper.cpp | TTS in four languages, word timings, stock search |
| `web/` | Vite, React 19 | Dashboard: Home, Brand Brain, Plan, Approve, Calendar, Autopilot, Research, Clips, Etsy, Pinterest, Instagram, Automations, Library, Styles, Settings |
| `mcp/` | `@modelcontextprotocol/sdk`, zod | 78 tools, prompts, resources |
| `shared/` | TypeScript | Contracts shared by all packages |

---

## Feature deep-dive

**Market research & strategy engine.** Pipeline `intake → keywords → discover → profile → social → ads → analyze → strategy`. Discovery via LLM reasoning plus the Etsy API (weighted by real sales) and Play Store. Ads from the Meta Ad Library, Google Ads Transparency Center and TikTok Ad Library, either through Apify actors or through `research_add_findings`, where the agent browses the libraries itself and feeds back what it saw. Analysis: ad counts per platform, active vs inactive, longest-running creatives, hooks / offers / CTAs, posting cadence. Output: positioning, messaging, 30-day plan, ad concepts, SEO keywords, quick wins, KPIs; JSON or Markdown; one-call apply to the Brand Brain; optional weekly refresh.

**Rendering.** Remotion at 1080×1920, 15 visual styles × 9 caption styles, kinetic typography, transitions, brand chrome, CTA cards; image posts 4:5, pins 2:3, carousels, stories. A Persian/Islamic design system with six illustrated card variants (mihrab, toranj, tazhib, kashi, shab, kaghaz). HyperFrames HTML+GSAP reels from six templates or fully custom HTML written by the agent. Kokoro (English) and Piper (Urdu, Arabic) voices run locally; whisper.cpp gives word timings for karaoke captions; eight royalty-free generated tracks (or yours) are ducked under the voice and mastered to -14 LUFS. Noto Nastaliq for Urdu, Noto Naskh for Arabic, script auto-detection per text block.

**Attention engine (the first three seconds).** Built from studying reels that hold viewers:

<p align="center"><img src="assets/readme/hook-openers.jpg" alt="Hook openers: scroll fake-out, the 33rd bead, stuck at 99%" width="720"></p>

- **Hook openers.** Short scenes that play before scene 1, each built on one attention principle and designed in-house. *Scroll fake-out* is a pattern break: the reel scrolls itself away to the next post, then snaps back with "Not yet." *Stuck at 99%* is anticipation: a loading bar stalls until the missing piece (one word of yours) drops in and completes it. *The 33rd bead* is anticipation for dhikr content: the last tasbih beads cross one at a time and the final one hesitates. One field on `create_reel` (`opener`), or a dropdown in the post drawer. Two studies of other creators' reels (a countdown and a spill) ship as references only.
- **Sound design, synthesized locally.** Whooshes on scene changes, a wooden click per bead and a soft chime on the 33rd, blips that fall silent when the bar stalls, a pop on the end card. No sample packs and no licences; mixed under the voice and loudness-normalized with the rest.
- **Hook scorer and 26 hook formulas.** Every hook is scored for curiosity, specificity and three-second clarity, and named by the formula it follows. "Hey guys, in this video…" scores 1.
- **Machine-voice filter.** `lint_copy` flags the phrases that make a caption read as AI-written ("it's not X, it's Y", em dashes, "game-changer", "unlock"…) and the planner is told not to write them in the first place.
- **Outlier ranking.** `research_rank_reels` measures each reel against its own account's median, so a 20x reel on a small account outranks a 1x reel on a huge one, and names the hook shape that did it. The planner reuses the shapes, never the wording.

**Clips (long video → reels).** Chunked local transcription with progress and resumability, SRT/VTT import, hook scoring (questions, numbers, "mistake", "secret", Urdu equivalents), layout detection (screen recording / talking head / split), ±5 s trims via chat, low-priority queue so it never blocks normal renders.

**Pinterest without an API.** The studio designs and queues pins; a publisher agent (another Claude session, or any HTTP client) claims the next due pin, uploads it on pinterest.com and marks it published with the pin URL. Leases expire after 30 minutes so a crashed worker never blocks the queue.

**Your own designs, posted as-is.** Finished artwork goes out exactly as designed: no template, no added text. In the dashboard, hover over an image in the brand's media library and click **Post as-is**. From Claude, use `create_photo_post` with the asset ids: one image makes a feed post, 2–10 make a carousel. The server only makes the copy Instagram accepts (JPEG, sRGB, at most 1440 px wide, under 8 MB, ratio between 4:5 and 1.91:1). If an image's ratio falls outside that range it gets padding, never a crop, and carousel slides are padded to the first slide's ratio. This runs on the server itself, so it works on a hosted Studio without a render PC. To get files onto a hosted Studio, use the browser upload, `upload_asset` (it sends a local file up, up to 30 MB) or `add_asset_from_url` (any public https link, up to 40 MB). Like every post, as-is posts wait for your approval.

**Your own reels, posted as-is.** An MP4 or MOV you made goes out as a reel exactly as it is: no render, no re-encode, no added music. Use **Post as-is** on a library video, or `create_video_post` from Claude.
- Studio reads the file and checks it against Instagram's reel specs: H.264 or HEVC, AAC, 23–60 fps, at most 1920 px wide, 3 s to 15 min, under 300 MB and 25 Mbps, with the moov atom at the front.
- If Instagram wouldn't take the file, Studio refuses it and says exactly why. The cover is either an image from the library or a frame from the video.

**Also post to the Facebook Page.** This is per brand and off by default: Instagram page → *Also post to the Facebook Page*, or `set_facebook_page` from Claude.
- After Instagram confirms a post, the same media and caption go to the linked Page: images as photos, carousels as one multi-photo post, reels as Page reels (3–90 s, at most 30 a day). Stories aren't copied.
- It needs the Unified-login connection. The system user needs content access to the Page, and the token needs `pages_show_list`, `pages_read_engagement` and `pages_manage_posts`.
- A Facebook failure is shown on the post and never touches the Instagram post.

**Copy older posts to the Facebook Page.** Use *Post to Facebook Page* on a posted post, *To Facebook* in the Instagram page's recent posts, or `repost_to_facebook` from Claude.
- It uses Studio's files when they still exist; otherwise it reads the media back from Instagram.
- Reels are copied only at full quality. Studio refuses, and says why, if Instagram returns a smaller copy or no file (which happens with licensed audio).
- The caption is the original, and the Instagram post is never changed.

**Weekly trend report** (Autopilot page, or `trend_report` / `set_trend_report` from Claude), every Monday at 09:00 by default.
- What it collects: hashtag top and recent posts (at most 30 hashtags per 7 days, Meta's limit), the public accounts you list, and your own week on Instagram and the Facebook Page.
- What it shows: the top 10 posts and a "what to make next" list built only from those numbers.
- Hashtag search needs Meta's App Review for *Instagram Public Content Access*. Until then, that section reports the error.

**Daily growth & plan email** (Autopilot page, or `set_daily_email` / `send_daily_email_test` from Claude), at 21:00 by default.
- It covers: followers today vs yesterday vs 7 days ago; today's posts with reach, likes, comments, saves and shares; comments handled; approvals waiting; the next 7 days; occasions from a daily-card API, with Hijri dates by the Azkaar app's tabular method; the hadith pool; and warnings.
- It's plain HTML, with no images and no tracking.
- Sending is configured in the server's environment, either SMTP or Resend:

| Variable | For |
|---|---|
| `SMTP_HOST`, `SMTP_PORT` (465), `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Any SMTP server, e.g. Gmail with an app password |
| `RESEND_API_KEY`, `MAIL_FROM` | Resend. `MAIL_FROM` must be on a domain verified in Resend |

**Daily jobs (no AI, server-side).** Set on the Autopilot page, or from Claude with `set_daily_feed`, `set_series_item`, `set_series_settings`, `run_daily_jobs` and `daily_jobs_status`.
- *Daily feed:* an https JSON API whose items each have a finished image becomes one as-is post per day.
  - Drafts are kept ready for the next 7 days, with captions built only from the item's fields through a template. `{{speakerEn|speakerUr}}` takes the first field that has a value, so a caption switches to English on its own once the API adds that field.
  - Items never repeat. When every item has been used, Studio reports it and stops instead of looping.
  - Every draft needs your approval. One that isn't approved by its slot never posts: it is skipped (its item goes back in the pool) or moved to the next free day.
- *Weekday series:* a fixed image and caption for each weekday, the same every week. If you add a second series, the two alternate week by week.
  - Each day's post goes out at Fajr plus an offset, using any prayer-times API that returns an ISO `fajr` time. If that API is down, Studio uses the nearest day's known Fajr, then a fixed time.
  - You approve the whole set once in the dashboard; tokens and MCP can't approve it. After that, each day posts on its own.
  - Before each post, Studio checks the image file and the caption byte for byte against what you approved. Any change, or the pause switch, holds the post for review.
  - The series images stay in the library after publishing because they're reused.
- *Publishing limit:* everything waits when Instagram's 24-hour limit is reached. Studio reads the limit from `content_publishing_limit` (50 per Meta's reference).

**Every comment gets an answer, no spam.** Comments that match no keyword get one of your approved thank-you replies.
- Replies rotate so none repeats within the last few.
- There's never more than one reply per comment, never the brand's own comments, never the same person twice on a post, nothing older than when you switched it on, and at most a set number per hour (default 30).
- Questions (a `?`, or a question word in English, Urdu or Roman Urdu) are never thanked. They wait in **Needs a reply** on the Automations page, or come up through `list_comment_queue` and `answer_comment`, unless automatic answers handle them (below).
- **Quiz posts:** every comment on the post gets one DM, Instagram's private reply to that comment.
  - The DM opens with "correct" or "not quite" (rotated openings you approve), then gives the answer with the full saying and its reference.
  - Answers count in any spelling; case and diacritics don't matter.
  - Nothing about the answer or the verdict is posted publicly. An optional public "Sent you a DM 📩" reply confirms it.
  - Instagram allows one private reply per comment, within 7 days of the comment, and 750 an hour per account; older comments are logged and skipped.
- You approve the reply lists and each quiz in the dashboard; any edit needs approval again.

**Automatic answers to real questions** (per brand, off by default; Automations page, or `set_auto_answers`).
- **Knowledge base:** facts read from the brand's website and your own facts and FAQ. Shopify stores give products, prices, sizes, options, stock, policy pages and the contact page. You approve the whole knowledge base once, and any edit needs approval again. The site is read again on a schedule (default every 24 h). Changes are never used silently: changed or removed facts stop being used until you review them.
- **Answerer:** Claude replies only from approved facts, in your brand voice and the commenter's language, briefly. Complaints, refunds and returns, order status, personal data, abuse and anything not covered stay in **Needs a reply**; these never reach the model. Every draft is checked before posting: each cited fact must exist, every number and link must appear in those facts, and nothing from `claimsToAvoid` is allowed. On Instagram it can optionally DM the product link.
- **When the facts don't cover it:** Claude reads the website live (a 30-minute cache), with the same checks. If the site clearly answers the question, it replies, the answer log shows the page, and the answer is saved as a FAQ entry. If the site doesn't answer it, nothing is posted. The question waits in **Needs a reply**, and an email goes out (at most every 30 minutes) to the brand's notify addresses, or to the daily email's recipients when none are set. Your reply is posted and saved as a FAQ entry, so the same question in any wording is answered automatically next time.
- **Learned FAQ:** this list is on the Automations page. Each entry is approved on its own: an answer you give in the dashboard is approved straight away, while one saved through an agent waits for your click. Editing an entry needs approval again, and you can remove any entry.
- **Controls:** on/off per brand and a maximum number of answers per hour (default 10). **Shadow mode** is the default when you switch it on: it drafts and logs without posting. Only you can go live, in the dashboard, and only after a day of shadow mode unless you confirm skipping it. The answer log shows the facts each reply used, and you can delete a posted reply in one click. Posted answers appear in the action history as `system` with source `auto-answer`.
- **Shopify store** (Automations → Shopify store): connect the brand's store with a Dev Dashboard app's Client ID and Client secret. Admin-created custom apps can no longer be made; Studio gets and renews Shopify's 24-hour token itself. Products, prices, sizes, stock, policies and pages become the knowledge base. Webhooks for product and inventory changes keep it current, plus a full sync every 6 hours. Price and stock changes apply without re-approval; your own facts and FAQ entries still need approval. Scopes: `read_products, read_inventory, read_locations, read_legal_policies, read_content, read_orders, read_discounts, write_discounts`.
- **Personalised offers** (Automations → Offers, or `set_offers` / `get_offers`). These stay within Meta's rules: no scraping and no cold DMs.
  - Commenters get one private reply with an offer you approved. This happens only if no other private reply already used that comment, and within 7 days of it.
  - People who DM, reply to a story or mention you in a story get a reply inside the messaging window. This needs the Instagram messaging webhook; the dashboard shows the callback URL and verify token.
  - Likers, savers and sharers are reached with an Instagram engagement audience (`meta_ads_create_engagement_audience`) and a PAUSED retargeting ad set.
  - Claude personalises each message but may only state an approved offer, and its numbers are checked. Studio adds a tracked link (UTM) and, when you switch it on, a single-use Shopify code.
  - Orders come back through Shopify's orders/create webhook and are matched to the offer by code or UTM.
  - You approve the offers once, and any edit needs approval again. Shadow mode is the default. Live mode and real codes can only be switched on in the dashboard. Limits per hour and per day, and the same person is never offered twice within the cooldown. The offer log shows who got which offer and whether they ordered.
- **Facebook Page comments** too, if you switch it on and the brand has a linked Page. This needs the Page token's user to have the MODERATE task and `pages_read_engagement`, `pages_read_user_engagement` and `pages_manage_engagement`.

**Meta Ads (per brand).** Read performance (account, campaigns, ad sets, ads) and creatives. Create campaigns, ad sets, creatives and ads, always PAUSED, with click-to-message destinations (Instagram Direct, WhatsApp, Messenger) and custom-audience targeting. Every write is previewed first (before → after) and only applied with the preview's `changeId`. Turning delivery on or changing a budget also needs `userConfirmed: true`, after the user explicitly approves that change. On the hosted Studio each brand uses its own Meta token: its Unified-login System User token, or a token saved in the dashboard; the shared `.env` token is never used there. `meta_ads_setup` checks for `ads_read` and `ads_management` and names exactly what's missing. Dashboard: Meta Ads page; MCP: `meta_ads_*`.

**Instagram growth.** Keyword comment → public reply + DM with the link, automation per post, hashtag strategy, alt text, insights, best-time learning.

---

## HTTP API

Every feature is a JSON endpoint on `:4300`; the dashboard and MCP server are both thin clients. Highlights:

```
POST  /api/brands                          create a brand from a URL
GET   /api/brands/:id                      brand + Brand Brain
PATCH /api/brands/:id                      edit the brain
POST  /api/brands/:id/research             start research → job id
GET   /api/research/jobs/:jobId            progress + log
GET   /api/research/reports/:id?format=md  report as Markdown
POST  /api/research/reports/:id/apply      merge into Brand Brain
POST  /api/research/reports/:id/findings   attach hand-gathered ads / metrics
POST  /api/posts                           create reel / image / carousel / story
POST  /api/posts/:id/change                natural-language change → re-render
POST  /api/posts/:id/approve               schedule
POST  /api/pinterest/claim                 lease the next due pin
POST  /api/pinterest/pins/:id/published    {pinUrl}
POST  /api/brands/:id/playstore/import     {url}
```

Request and response shapes live in `shared/types.ts`.

---

## Integrations and keys

| Integration | Needed for | Cost |
|---|---|---|
| **Anthropic API** or **Claude Code subscription token** | Brand analysis, planning, scripts, research strategy, chat | Your plan |
| **Instagram API with Instagram Login** or **with Unified login** (Meta app; per brand) | Publishing, comments, DMs, insights | Free |
| **Etsy Open API v3** (seller app) | Full shop import | Free |
| **Pexels / Pixabay** | Stock b-roll | Free |
| **Apify** | Automated ad-library / Instagram scraping in research | Optional (≈ $1 per run); agents can gather findings by hand instead |
| **Kokoro, Piper, whisper.cpp, Remotion, HyperFrames** | Voice, captions, rendering | Free, local |

---

## Design principles

1. **Local-first, privacy-first.** Your data, models and renders stay on your disk. The only outbound calls are the ones you configure.
2. **Agents do; humans decide.** Generation is unlimited, publication is gated. Every irreversible action has a human checkpoint.
3. **Grounded generation.** Every word is written against a structured Brand Brain and real competitor data, never a blank prompt.
4. **Composable engines.** Renderer, voice and research are independent packages behind typed contracts.
5. **Zero marginal cost.** No fee per render, per voice minute or per transcription minute.

---

## Roadmap

- Native Pinterest API publishing (alongside the agent protocol)
- TikTok and YouTube Shorts publishing
- A/B hook testing with automatic winner promotion
- Ad-creative generation straight from research "winners"
- GPU render path and avatar presenters
- Hosted multi-tenant mode

---

## Work with me

I build agentic marketing and content systems like this one for brands, agencies and SaaS teams: MCP servers and tool design, LLM pipelines grounded in real data, programmatic video (Remotion / HTML), multilingual TTS and captioning, Instagram / Pinterest / Etsy / Play Store integrations, and research automation over ad libraries.

Want this adapted to your stack, extended with new channels, or a bespoke agent workflow built on top of it? Open an issue on this repository or reach out through my GitHub profile.

---

## License

[MIT](LICENSE). Use it, change it, ship it. Third-party components keep their own licences (Remotion: free for individuals and teams of up to three; HyperFrames: Apache-2.0; Kokoro, Piper and whisper.cpp: see their repositories).
