<picture>
  <source media="(max-width: 600px)" srcset="assets/readme/hero-phone.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="assets/readme/hero.png">
  <img src="assets/readme/hero.webp" alt="Social MCP Studio. Give it a website, get a week of posts. Short sample reels play beside the headline." width="100%">
</picture>

# Open-source AI social media scheduler and marketing studio

**Social MCP Studio** plans, writes, designs and schedules posts for Instagram, Facebook Pages and LinkedIn. You approve them from a dashboard or your phone. It's free, self-hosted on your own computer or server, and includes an [MCP](https://modelcontextprotocol.io) server, so AI assistants such as Claude can operate it.

[**Get started**](#get-started) · [Use it from Claude](#use-it-from-claude-mcp-server) · [Self-host it](#self-host-it-on-a-server) · [All features](#reference)

## How a post gets made

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/readme/steps-phone-dark.png">
  <source media="(max-width: 600px)" srcset="assets/readme/steps-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/steps-dark.png">
  <img src="assets/readme/steps.png" alt="Six steps: paste a link, it learns the brand, it plans the week, it makes the posts, you approve, it publishes." width="100%">
</picture>

## What it looks like

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/readme/approval-phone-dark.png">
  <source media="(max-width: 600px)" srcset="assets/readme/approval-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/approval-dark.png">
  <img src="assets/readme/approval.png" alt="The Approve screen on a phone, with a finished reel waiting for a yes." width="100%">
</picture>

**Approve from your phone.** Swipe through finished posts. Ask for a change in plain words and it makes the post again. An approval covers that exact version.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/readme/library-phone-dark.png">
  <source media="(max-width: 600px)" srcset="assets/readme/library-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/library-dark.png">
  <img src="assets/readme/library.png" alt="The Library, with finished reels and image posts for one brand." width="100%">
</picture>

**Everything in your brand's style.** Reels and posts use your colours, voice and logo. Plan them on a calendar, or let the app use your best posting times.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="assets/readme/answers-phone-dark.png">
  <source media="(max-width: 600px)" srcset="assets/readme/answers-phone.png">
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/answers-dark.png">
  <img src="assets/readme/answers.png" alt="Automatic answers to comment questions, with one complaint left for a person." width="100%">
</picture>

**Answer questions with facts you approved.** Complaints, refunds and order problems always wait for a person.

<sub>Every screen and post above was made in the app with sample data for a fictional brand, Demo Roastery.</sub>

## Social media automation features

| Area | What it does |
|---|---|
| **Create** | Reels in 15 styles with voiceover and captions, carousels, stories, image posts and Pinterest pins. Or post your own designs unchanged. |
| **Research** | Competitors, their ads, and a plan you can apply to the brand. |
| **Publish** | Instagram, Facebook Pages and LinkedIn profiles on schedule. LinkedIn company pages by hand until LinkedIn approves your app. Pinterest through a publishing agent. |
| **Reply** | Instagram comment-to-DM automation, thank-you replies, and answers from approved facts. |
| **Sell** | Product data from Shopify and Etsy, approved offers with tracked links, and Meta ads that start paused. |
| **Languages** | English, Urdu, Roman Urdu and Arabic. Urdu and Arabic are both set in Lateef (Noto Naskh Arabic only as a fallback). |

## You stay in charge

- Nothing is posted until you approve it, or approve the rule behind it (a fixed weekly series, a reply list).
- Editing an approved post sends it back to you.
- Every reel and story gets a sound check after it renders. One that fails can't be approved or published until it's fixed.
- Ads are created paused. Turning one on or changing its budget needs your explicit yes.
- The history shows who changed what.

## Get started

You need [Node.js](https://nodejs.org) 24 or newer and about 4 GB of free disk space.

```bash
git clone https://github.com/furqankhyraj/marketing_studio.git
cd marketing_studio
npm run setup
npm start
```

Open **http://localhost:5173**, choose **New brand** and paste a link. Then connect Claude in **Settings**, so it can write and research. Without it, the app uses simpler built-in writing rules.

The app is free. You pay only for services you connect, such as Claude or ad spend. If other people use your Studio, or it does work for clients, connect an Anthropic API key and not a personal Claude subscription ([Anthropic's rules](https://code.claude.com/docs/en/legal-and-compliance)).

<details>
<summary><b>First time using a terminal?</b></summary>

1. Install Node.js from [nodejs.org](https://nodejs.org) with the default options.
2. On this page choose **Code → Download ZIP** and unzip it.
3. Open a terminal in that folder. Windows: click the folder's address bar, type `cmd`, press Enter. Mac: right-click the folder → **New Terminal at Folder**.
4. Run `npm run setup` once, then `npm start`. Keep that window open while you use the app.

To update, download the ZIP again (or run `git pull`) and run `npm run setup` once more. Your data stays in the `data/` folder.

| Symptom | Fix |
|---|---|
| `'npm' is not recognized` | Node.js isn't installed or the terminal was open before the install. Install Node, then open a **new** terminal. |
| `npm run setup` stops with a red error | Check your internet connection and run it again; it resumes where it stopped. |
| The page at localhost:5173 doesn't load | The `npm start` window must stay open. Look at it for a red error line. |
| First render is very slow | Normal: the first render after a start warms up the engine (a 20 s reel takes 3–4 minutes on a laptop CPU afterwards). |
| Windows SmartScreen / Defender prompt | Allow Node.js; it's the app's own engine listening on your computer only. |
| Something else | Open an issue on this repository with the red text from the terminal. |

</details>

<details>
<summary><b>Connect Instagram</b></summary>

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

</details>

<details>
<summary><b>YouTube Shorts and TikTok setup</b></summary>

Studio can send each approved reel to YouTube Shorts and TikTok as well as Instagram. Before the **Connect** buttons on the *YouTube & TikTok* page work, the owner needs a Google Cloud project and a TikTok developer app, and the server needs four environment variables. Until then the page shows which variables are missing and the redirect URL to register.

Both redirect URLs are built from the server's `SERVER_URL`. For studio.douzetech.com:

| Platform | Redirect URL to register |
|---|---|
| YouTube (Google) | `https://studio.douzetech.com/api/youtube/callback` |
| TikTok | `https://studio.douzetech.com/api/tiktok/callback` |

The *YouTube & TikTok* page shows the exact URL this Studio uses, with a copy button. Use that one if it's different.

#### YouTube

1. **Project.** In the [Google Cloud console](https://console.cloud.google.com/), create a project (or reuse one).
2. **API.** APIs & Services → Library → *YouTube Data API v3* → Enable.
3. **Consent screen.** Open *Google Auth Platform* ([Google's guide](https://support.google.com/cloud/answer/15544987)). Under *Branding*, fill in the app name, support email and developer email ([Google: app branding](https://support.google.com/cloud/answer/15549049)). Under *Audience*, choose user type *External*. Under *Data Access*, add the scopes `https://www.googleapis.com/auth/youtube.upload` and `https://www.googleapis.com/auth/youtube.readonly` (Studio uploads videos and reads the channel name, nothing else).
4. **Publish the app.** Under *Audience*, press *Publish app* so the status is *In production*. In *Testing*, Google's refresh tokens expire after 7 days and you would have to reconnect every week ([Google: refresh token expiration](https://developers.google.com/identity/protocols/oauth2#expiration)). Until Google verifies the app, the sign-in shows an "unverified app" screen and the app is limited to 100 new users ([Google: unverified apps](https://support.google.com/cloud/answer/7454865)). Google's page doesn't say how to get past that screen; if it blocks you, ask for verification there.
5. **Client.** Under *Clients*, create a client of type *Web application*. Under *Authorised redirect URIs* add the YouTube redirect URL above. Save, then copy the client ID and client secret.
6. **Server.** Add them to the server's environment (Coolify → the Studio app → Environment variables) and redeploy:
   - `YOUTUBE_CLIENT_ID`
   - `YOUTUBE_CLIENT_SECRET`
7. **Connect.** In Studio, pick the brand, open *YouTube & TikTok* → *Connect YouTube*, and sign in with the Google account that owns the channel. Then choose who can watch, answer "Made for kids?", and switch *Send reels to YouTube* on.

**Private or public?** Google used to force every upload from an unverified project to private until the project passed an audit. Google removed that rule on 2 November 2026: uploads now get the privacy Studio sends ([YouTube API revision history](https://developers.google.com/youtube/v3/revision_history)). No audit is needed to post publicly.

**Limits.** A project can make 100 uploads a day by default ([videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert)). For more than that, send Google a [quota extension request](https://support.google.com/youtube/contact/yt_api_form).

**Shorts.** Studio uploads reels that are vertical (or square) and up to 3 minutes long; YouTube treats those as Shorts ([YouTube Help](https://support.google.com/youtube/answer/15424877)). Anything else is skipped and the reason is shown on the post.

#### TikTok

1. **App.** At [TikTok for Developers](https://developers.tiktok.com/), sign in and create an app. Fill in the app name, icon, description, website, Terms of Service and Privacy Policy URLs. TikTok reviews these ([App review guidelines](https://developers.tiktok.com/doc/app-review-guidelines)): the website can't be just a landing or login page, the Terms and Privacy links must be visible without opening a menu, and the site in the demo video must be on the same domain as the website you enter.
2. **Products.** Add *Login Kit* and *Content Posting API*.
   - Login Kit → *Redirect URI*: add the TikTok redirect URL above (https, no query string; [Login Kit for Web](https://developers.tiktok.com/doc/login-kit-web)).
   - Content Posting API: to let Studio post straight to the profile, turn on the *Direct Post* setting. Leave it off if you only want drafts in the TikTok inbox ([Direct Post get started](https://developers.tiktok.com/doc/content-posting-api-get-started)).
3. **Scopes.** `user.info.basic` and `video.upload` (drafts). Add `video.publish` only if you turned on Direct Post.
4. **Review.** Submit the app for review. A first review needs a demo video of the whole flow, recorded with the app in the developer portal's sandbox (see the review guidelines). Studio's *YouTube & TikTok* page and a reel being sent are the flow to show.
5. **Server.** Copy the client key and client secret into the server's environment and redeploy:
   - `TIKTOK_CLIENT_KEY`
   - `TIKTOK_CLIENT_SECRET`
6. **Connect.** In Studio, pick the brand, open *YouTube & TikTok* → *Connect TikTok*, sign in with the brand's TikTok account, and switch *Send reels to TikTok* on.

**Draft or direct.** The default is *draft*: each reel lands in the TikTok app's inbox and you post it from there (you can add a TikTok sound then). *Posted directly* puts it on the profile at the reel's time. TikTok asks for a review on every post, so each reel's screen shows its TikTok part: the account, who can see it, comments/Duet/Stitch and the content disclosure (*Your brand* → "Promotional content", *Branded content* → "Paid partnership", never "Only me"). It is filled in from the brand's settings on the *YouTube & TikTok* page and can be changed for one reel; approving the reel agrees to TikTok's Music Usage Confirmation (and Branded Content Policy). A reel with no audience chosen goes to the inbox as a draft.

**Audit.** Until TikTok audits the app, everything posted through the API is private ("Only me"), and at most 5 users a day can post through it ([Content Posting API](https://developers.tiktok.com/doc/content-posting-api-get-started), [content sharing guidelines](https://developers.tiktok.com/doc/content-sharing-guidelines)). That's why draft is the default: a draft you finish in the app can be public. After the review, ask TikTok for the Content Posting API audit (linked from the [Direct Post guide](https://developers.tiktok.com/doc/content-posting-api-get-started)) so direct posts can be public too.

**Other TikTok limits.** At most 5 drafts can wait in the inbox in any 24 hours. With Direct Post, an account can post about 15 times a day, counting every app that posts to it. Studio's login lasts 180 days and is refreshed automatically; after that, connect again.

#### What Studio does with the logins

- Tokens are stored encrypted on the server and are never shown, logged or sent to Claude. Nobody pastes a token anywhere: Connect opens Google's or TikTok's own sign-in.
- Access tokens are refreshed before they expire and twice a day by a background job.
- Where a reel goes is fixed when you approve it: the approval card says *Goes to: Instagram, YouTube Shorts (public), TikTok (draft in the TikTok inbox)*. Switching a channel on later doesn't change reels you've already approved.
- If one channel fails, the others still go out. The post shows each channel's result, and *Try YouTube / TikTok again* re-sends the ones that failed.
- The same YouTube channel or TikTok account can't be connected to two brands (the post is held and you get an email).

</details>

## Use it from Claude (MCP server)

The Studio comes with an MCP server of more than 120 tools, so an assistant can plan, create, check results and report back. It's told to ask you before anything is approved or posted.

- **Claude Desktop:** quit Claude, run `npm run claude:add`, and open it again.
- **Claude Code:** run `npm run mcp:config` and paste the command it prints.

Then ask: *"Plan next week for my brand, three reels and two image posts, and show me when they're ready."*

## Self-host it on a server

Host it and posts go out while your computer is off.

<details>
<summary><b>Server setup</b></summary>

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
| `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` | Optional. Google OAuth client for sending reels to YouTube Shorts. See *YouTube Shorts and TikTok setup* above. |
| `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | Optional. TikTok developer app for sending reels to TikTok. Same guide. |

The server refuses to start without the password and tokens. Everything except `/files` (the media Instagram downloads) needs a login or a token.

**Several people, separate workspaces.** The owner adds people under Settings → People. Each person signs in as themself and only sees their own brands, posts, connected Instagram accounts, research and chats; the owner does not see theirs either. Everyone can create personal tokens for the MCP endpoint, which reach only their own workspace. Server settings, storage and the AI key stay with the owner, and everyone shares that key and the render machines. Media files under `/files` are served by unguessable address without a login, because Instagram has to download them.

**On the render PC**, start the Studio as usual with two extra variables: `CLOUD_URL` (the server address) and `CLOUD_WORKER_TOKEN`. That PC then renders for the server and stops scheduling, publishing and replying by itself, so the two never post the same thing twice. Windows and macOS both work, and several machines can render for one server: each job goes to whichever asks first. Every voice-over comes from Google AI Studio (Gemini TTS): the brand owner's key travels with each job, and there is no fallback voice, so a reel whose voice can't be made fails with the reason. `Dockerfile.worker` builds a Linux render worker that can run on the same server as the hosted Studio: give it `CLOUD_URL`, `CLOUD_WORKER_TOKEN` and a `/data` volume, and cap it (for example `--cpus 1.5 --memory 3g`) so renders never starve the site. With `WORKER_ROLE=backup` and `STUDIO_COMMIT` set it is only a backup: it gets jobs when no other render machine has been there for 2 hours, only on the hosted Studio's own commit, and never long videos. `scripts/render-fallback` starts and stops it.

**Move an existing Studio to the server** once: set `STUDIO_ALLOW_IMPORT=1` on the server, stop the local Studio, run `node scripts/push-to-cloud.mjs` with the same two variables, then remove `STUDIO_ALLOW_IMPORT`.

**Claude, from anywhere.** The server exposes the same MCP tools over HTTP at `/mcp` with the API token as a bearer header. The local stdio server also works against a hosted Studio: set `SOCIAL_MCP_API` to the server address and `SOCIAL_MCP_TOKEN` to the API token.

**Disk space.** As soon as Instagram confirms a post, Studio deletes that post's rendered files from the server and keeps only a 400 px thumbnail; the caption and the Instagram link stay with the post. For an as-is post it also deletes the uploaded originals. Media that another unpublished post, an automation, a pin or an Etsy listing still uses is kept, as are the rendered files while Pinterest may still make a pin from the post. Failed posts are never touched. Settings → Storage turns this off (`cleanupAfterPublish`, on by default). Brand-library photos used inside template reels stay. Anything left over is covered by the older rule: a published post's video is deleted 30 days after it goes live (Settings → Storage changes the number; 0 keeps everything). Every cleanup is logged in the post's history and the server log.

Reel covers: the render PC makes the branded cover with each reel it renders and sends it back with the video (an older render PC sends none, and Instagram then uses a frame of the video). The hosted Studio never tries to render one itself.

Not hosted yet, still PC-only: HTML template reels, stock search, a cover re-render on its own (re-render the reel instead), Pinterest pin images, clips cut from long videos, and transcribing reels for the voice profile.

</details>

## Reference

<details>
<summary><b>All features in detail</b></summary>

**Market research & strategy engine.** Pipeline `intake → keywords → discover → profile → social → ads → analyze → strategy`. Discovery via LLM reasoning plus the Etsy API (weighted by real sales) and Play Store. Ads from the Meta Ad Library, Google Ads Transparency Center and TikTok Ad Library, either through Apify actors or through `research_add_findings`, where the agent browses the libraries itself and feeds back what it saw. Analysis: ad counts per platform, active vs inactive, longest-running creatives, hooks / offers / CTAs, posting cadence. Output: positioning, messaging, 30-day plan, ad concepts, SEO keywords, quick wins, KPIs; JSON or Markdown; one-call apply to the Brand Brain; optional weekly refresh.

**Rendering.** Remotion at 1080×1920 (long videos: 3840×2160), 15 visual styles × 9 caption styles, kinetic typography, transitions, brand chrome, CTA cards; image posts 4:5, pins 2:3, carousels, stories. A Persian/Islamic design system with six illustrated card variants (mihrab, toranj, tazhib, kashi, shab, kaghaz). HyperFrames HTML+GSAP reels from six templates or fully custom HTML written by the agent. Voice-over comes only from Google AI Studio (Gemini TTS, Urdu, English, Arabic); whisper.cpp gives word timings for karaoke captions; eight royalty-free generated tracks (or yours) are ducked under the voice and mastered to -14 LUFS. The script of each text block is detected automatically. Urdu text uses Lateef (500/700), drawn 1.3× larger than Latin text with line height about 1.45, since Lateef runs small; Arabic is set in Lateef too.

**Sound check.** Each rendered reel and story is listened to before it reaches Approvals, and the result shows on the post:
- **Voice:** whisper.cpp transcribes the finished video and compares it with the script, in English, Urdu or Arabic. Missing, cut-off or garbled words past a set share fail the check.
- **Levels:** loudness near -14 LUFS, no clipping (true peak at most -1 dBTP), the voice clearly above the music, no dead silence of 3 seconds or more.
- **Music fit:** [CLAP](https://huggingface.co/laion/clap-htsat-unfused) (Apache-2.0, runs locally) tags the track's mood and energy. If they don't suit the reel and the brand's tone, the check says so and suggests tracks from the library.

A failed check sends the post back with the reasons. Approval needs a passing check on the current version. The limits live in code, not settings. MCP: `audio_review`. The CLAP model (about 160 MB) downloads on the first check.

**Attention engine (the first three seconds).** Built from studying reels that hold viewers:


- **Hook openers.** Short scenes that play before scene 1, each built on one attention principle and designed in-house. *Scroll fake-out* is a pattern break: the reel scrolls itself away to the next post, then snaps back with "Not yet." *Stuck at 99%* is anticipation: a loading bar stalls until the missing piece (one word of yours) drops in and completes it. *The 33rd bead* is anticipation for dhikr content: the last tasbih beads cross one at a time and the final one hesitates. One field on `create_reel` (`opener`), or a dropdown in the post drawer. Two studies of other creators' reels (a countdown and a spill) ship as references only.
- **Sound design.** Whooshes on scene changes, a wooden click per bead and a soft chime on the 33rd, blips that fall silent when the bar stalls, a pop on the end card. No sample packs and no licences; mixed under the voice and loudness-normalized with the rest.
- **Hook scorer and 26 hook formulas.** Every hook is scored for curiosity, specificity and three-second clarity, and named by the formula it follows. "Hey guys, in this video…" scores 1.
- **Machine-voice filter.** `lint_copy` flags the phrases that make a caption read as AI-written ("it's not X, it's Y", em dashes, "game-changer", "unlock"…) and the planner is told not to write them in the first place. It also offers optional wording suggestions (stock words and Instagram slop such as "stop scrolling", from a curated list adapted from instagram-agent-skill, English brands only; invisible characters in any language, keeping emoji joiners, flags and Arabic-script marks). Each is a find/replace the owner accepts with one click in the post drawer, as a normal edit; nothing changes by itself. Brand Brain → "Words we keep" switches words off.
- **Your voice.** Pick 3 of your own reels in Brand Brain: Studio transcribes them with the clips whisper (on the PC), measures how fast you speak and drafts the words you use, the words you never say, pace and sample lines. Once you edit and approve it, the planner, hooks and captions are written in it and the beat sheet uses your speaking rate. It never takes numbers or results from what you said. A hosted Studio can't transcribe: paste the transcripts there, or make it on the PC. MCP: `voice_profile`.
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
- It covers: followers today vs yesterday vs 7 days ago; today's posts with reach, likes, comments, saves and shares; comments handled; approvals waiting; the next 7 days; occasions from a daily-card API, with Hijri dates; the hadith pool; and warnings.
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

**LinkedIn posts (personal profile).** A team of agents searches the web for what people are talking about, chooses the story and angle, writes a short post (40 to 70 words) with 3 fitting hashtags, draws its image and reviews the result. It goes out after you approve it. No other computer has to be on.
- Topics take turns by day. Stories come from Hacker News and the public feeds you choose; facts come from those articles and your own notes. Every claim carries an exact quote from its source, and a figure that isn't in a quote from news or your notes is rejected.
- Images use large type, 3D objects and your brand's colours: a giant number, an object, before and after, a chart or a quote on torn paper.
- Post now or choose a time. Scheduled and posted LinkedIn posts appear in Calendar. Posts scheduled on LinkedIn itself can't be read, so they don't.
- Approving covers exactly the version and time you saw; any edit clears it. API and MCP tokens can write drafts (`linkedin_*` tools) but can't approve, schedule or post.
- If the connection drops while posting, Studio asks you to check LinkedIn instead of posting again.

<details><summary><b>LinkedIn setup</b></summary>

#### 1. Create the LinkedIn app (once)

1. Go to https://www.linkedin.com/developers/apps and choose **Create app**. LinkedIn asks for an app name, a company **LinkedIn Page**, a privacy policy link and a logo. The Page can't be changed later.
2. **Products** tab: add **Sign in with LinkedIn using OpenID Connect** and **Share on LinkedIn**. Both are self-service.
3. **Auth** tab: under redirect URLs add the address shown in Studio → LinkedIn → App keys (`SERVER_URL` + `/api/linkedin/callback`).
4. Copy the **Client ID** and **Client Secret** from the Auth tab into Studio → LinkedIn → App keys. They can also be set on the server as `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET`. Never paste them into a chat.
5. In Studio → LinkedIn press **Connect LinkedIn** and allow access.

A connection lasts 60 days. LinkedIn gives automatic renewal to approved partners only, so Studio emails you 10 and 3 days before it ends and when it has ended. Reconnecting while it still works skips LinkedIn's consent screen.

#### 2. Email

Approval emails need the server's mail settings: `MAIL_FROM` plus either `RESEND_API_KEY`, or `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` and `SMTP_PASS`. Without them, drafts still appear on the LinkedIn page.

#### 3. Daily draft

LinkedIn belongs to a Studio brand, so make one for the profile first (its colours are used on the images). Then in Studio → LinkedIn → My profile → Daily draft:

Set the time, timezone, audience and topics. Each topic has its own news feeds, and can name one product of yours with its page.

Save, try **Write one now**, then switch the daily draft on.

#### Your own work in the posts

The server can't read the repositories. Real work reaches posts as notes: add them on the LinkedIn page, or let an assistant that can see the repositories call `linkedin_add_note`. Posts say "I built" only when a note supports it.

#### Sources

- [Share on LinkedIn](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin)
- [Getting access](https://learn.microsoft.com/en-us/linkedin/shared/authentication/getting-access)
- [Authorization code flow](https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow)
- [Create an app for a LinkedIn Page](https://www.linkedin.com/help/linkedin/answer/a1667239)

</details>

**LinkedIn company page.** Studio → LinkedIn → Company page has its own topics, days (Tuesday and Thursday at first), rules and drafts. Its posts come from pages of your own website, tied to a news story when one fits, and don't repeat the stories on your profile. Until LinkedIn lets Studio post to the page, an approved post waits as "Ready to post" with its text, image and a link to the page. If you chose a time, you get an email then.

<details><summary><b>Posting to a company page automatically</b></summary>

This needs LinkedIn's Community Management API, which LinkedIn reviews and gives only to registered organizations ([requirements](https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review)).

1. Create a second LinkedIn app for the company page. It can't have any other product, so the app for your profile won't do.
2. A super admin of the page opens the app's verification link and approves it, within 30 days.
3. Under **Products**, request the **Community Management API**. The form needs a verified business email, the organization's legal name and registered address, its website and its privacy policy. If LinkedIn refuses, a new request needs a new app.
4. Under **Auth**, add the redirect address shown in Studio, then save the app's keys in Studio → LinkedIn → Company page → App keys.
5. Save the page's address from its admin screen (it has the page's number), then press **Connect LinkedIn**.
6. Development access is for building and testing, for up to 12 months. Standard access needs a second review, with a screen recording and a test login.

</details>

**Its own web search and page reader.** The research agents find and read current stories with no search service or key. Claude's web search is an optional extra.
- *Search index:* public news feeds and news sitemaps are read every 30 minutes on the hosted Studio and kept for 60 days in `news.sqlite`, a file you can delete at any time. Newer stories and stories several outlets cover rank higher. It finds only what those sources published, and it doesn't know synonyms. `NEWS_INDEX=on` runs it on a local Studio, `off` stops it.
- *Page reader:* follows robots.txt, reads each site slowly, and skips logins, paywalls, blocks and human checks with the reason. If the site published the article's text in its own feed, that text is used instead. It only opens public https addresses.
- *Browser (optional):* pages that need JavaScript open in Chromium, a separate service in `browser/`. It has no logins, saved cookies, downloads or form submission. `browser/compose.yaml` runs it on a closed network (tested on Docker 29): it can't reach the server, the database or other apps, and pages load only through a small filter that allows public https addresses. Put Studio on its `studio` network, set `BROWSER_URL=http://door:4400`, and the same long random `BROWSER_TOKEN` on both. `BLOCK` lists the server's own public addresses, which the filter also refuses.
- *MCP tools:* `news_search`, `news_trending`, `read_web_page` (owner only).
- *Server browser for you:* `browser/desktop/` runs a normal Chromium on the server that you open from your Mac through an SSH tunnel, so sites see the server's IP and location, not yours. See its README.

**Instagram growth.** Keyword comment → public reply + DM with the link, automation per post, hashtag strategy, alt text, insights, best-time learning.

</details>

<details>
<summary><b>Company portal</b></summary>

**Company** in the dashboard shows what an agent team is doing and what needs you. A researcher, strategist, copywriter, designer and reviewer plan and make posts for a brand, handing the work to each other. Nothing publishes until you approve that exact post; editing it clears the approval.

- **Agents:** with a Claude subscription token (`claude setup-token`), each agent runs in Claude Code with web search and Studio's own tools, and no shell or file access. With an Anthropic API key it runs through the API instead. Use an API key if you run Studio as a service for others.
- **Limits:** agents run only when there is work, stop at a daily limit ($3 by default, counted at API prices) and have a pause button.
- **Questions:** when an agent needs something only you know, the board shows one plain question, the text it's about, and buttons that answer it. The agents use your answer from then on.
- **Email:** set `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM` (or `RESEND_API_KEY` and `MAIL_FROM`) on the server to get each approval by email.
- **Daily email:** once a day (21:00 in Studio's timezone by default) the owner gets a short email in Roman Urdu: what needs approval, what got done and what went wrong, counted from Studio's own records. Change the time or switch it off in Company → Settings.
- **Ideas:** write what Studio should do better in Company → Ideas. A coding assistant outside Studio can take them one at a time over MCP (`ideas_list`, `ideas_take_next`, `ideas_report`, `studio_improvements`) and report a branch and commit. "Make it live" records the owner's decision on that exact commit and deploys nothing. The assistant can't approve or mark anything live.
- **Mailbox:** connect any IMAP mailbox in Company → Settings. Studio sorts new email and drafts replies from your own websites and approved answers. Each reply waits for your approval of its exact text. The password is stored encrypted, and links and attachments are never opened. Email text is sent to Anthropic for drafting.
- **Outreach:** import leads from a CSV (Name, Country and Email columns) in Company → Outreach. Studio drafts one first email per lead from that lead's facts, and sends it from the connected mailbox only after you approve its exact text: 20 a day by default, with your postal address and an opt-out line. UK leads need a company mark, and anyone on the do-not-email list is skipped. With **Send automatically** on (Sending, off by default), first emails go out without your approval: Studio reads the lead's website, a second run compares every claim with it, and anything it can't confirm waits in Approvals. It sends Monday to Friday, 9:00 to 16:00 the lead's time, stops by itself after bounces, complaints or refusals, and looks for similar businesses in Overture Maps open data when few leads are left. Each lead's facts are sent to Anthropic for drafting.
- **GitHub clones:** GitHub keeps 14 days of clone counts. Studio saves every day, using a fine-grained token with "Administration: read".
- **Other parts of Studio** can add approvals with `registerApprovalSource` in `server/src/approvals.ts`.
- **Try it without a key:** `server/test/standin-api.ts` answers with test data.

</details>

<details>
<summary><b>Main MCP tools</b></summary>

| Domain | Tools |
|---|---|
| Brand & strategy | `list_brands` `create_brand` `get_brand` `analyze_brand` `update_brand_brain` `run_audit` `get_latest_audit` `plan_content` `suggest_hooks` `apply_hook` `score_hook` `list_hook_formulas` `lint_copy` `beat_sheet` `voice_profile` `list_occasions` |
| Market research | `research_start` `research_status` `research_report` `research_add_findings` `research_rank_reels` `research_top_reels` `research_apply` |
| Content creation | `create_reel` `create_html_reel` `create_reel_from_html_template` `create_image_post` `update_image_post` `create_carousel` `create_story` `render_cover` `request_change` `update_post` `wait_for_render` `audio_review` `get_post` `list_posts` `delete_post` |
| Clips | `clips_start_job` `clips_job_status` `clips_make_custom` |
| Media & audio | `list_assets` `upload_asset` `search_stock` `add_stock_asset` `list_styles` `list_html_templates` `list_voices` `list_music` `set_post_music` `generate_alt_text` |
| Autopilot & calendar | `get_autopilot` `set_autopilot` `run_autopilot` `autopilot_digest` `get_calendar` |
| Publishing & growth | `approve_post` `publish_now` `preview_publish` `connect_instagram_url` `instagram_insights` `set_growth_options` `create_automation` `list_automations` `delete_automation` `get_comment_log` |
| Etsy & Play Store | `etsy_import` `etsy_list_listings` `etsy_add_listing` `etsy_create_posts` `playstore_import` `playstore_get` |
| Pinterest | `pinterest_settings` `pinterest_status` `pinterest_generate` `pinterest_queue` `pinterest_update_pin` `pinterest_claim_next` `pinterest_mark_published` `pinterest_mark_failed` `pinterest_release` |

</details>

<details>
<summary><b>How the code is organised</b></summary>

| Folder | Stack | Responsibility |
|---|---|---|
| `server/` | Express 5, `node:sqlite`, TypeScript | API, Brand Brain, planner, autopilot, research pipeline, render/voice/publish workers, scheduler, Instagram, Etsy, Play Store, Pinterest queue, chat agent |
| `renderer/` | Remotion 4, React | Reels, image posts, pins, carousels, stories, clip reels, Persian art components |
| `hyperframes/` | HTML + GSAP, Chromium | Template and free-form HTML reels |
| `voice/` | Google AI Studio (Gemini TTS), whisper.cpp | Voice-over (Urdu, English, Arabic), word timings, stock search |
| `web/` | Vite, React 19 | Dashboard: Home, Brand Brain, Plan, Approve, Calendar, Autopilot, Research, Clips, Etsy, Pinterest, Instagram, Automations, Library, Styles, Settings |
| `mcp/` | `@modelcontextprotocol/sdk`, zod | Tools, prompts, resources |
| `shared/` | TypeScript | Contracts shared by all packages |

The dashboard and the MCP server use the same HTTP API on port 4300. Request and response types are in `shared/types.ts`.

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

</details>

## Common questions

**Is it free?** Yes, the app is free and MIT licensed. You pay only for services you connect, such as Claude or ad spend.

**Which social networks does it post to?** Instagram, Facebook Pages and LinkedIn personal profiles. Pinterest pins are queued for a publishing agent.

**Can it post without asking me?** Only when you have approved the post, or the rule behind it.

**Does my computer have to stay on?** No. Host it on a server and finished posts go out while your computer is off. Rendering new reels and designs needs a computer that is on.

## Work with me

I build marketing and content systems like this for brands, agencies and software teams. [Open an issue](https://github.com/furqankhyraj/marketing_studio/issues) or reach me through [my GitHub profile](https://github.com/furqankhyraj).

## License

[MIT](LICENSE). Other components keep their own licences. Remotion, which renders the videos, is free for individuals and companies of up to 3 people; larger companies [need a licence](https://www.remotion.dev/license).
