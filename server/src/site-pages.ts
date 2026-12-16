// Public pages of a hosted Studio: the homepage people see before signing in, the Privacy Policy and the Terms of
// Service. Platform reviews (TikTok, Meta, Google) need an externally facing site, complete policies that name the
// app and the company, and the same app icon on the site, in the browser tab and at the top of both policies.
// Names come from env so another company running this open-source Studio can put its own:
//   SITE_APP_NAME (DouzeTech Studio) · SITE_COMPANY (DouzeTech) · SITE_COMPANY_URL (https://douzetech.com)
//   SITE_CONTACT_EMAIL (furqan@douzetech.com) · SITE_COUNTRY (Pakistan)
const env = (k: string, d: string) => (process.env[k] ?? "").trim() || d;
export const site = () => ({
  app: env("SITE_APP_NAME", "DouzeTech Studio"),
  company: env("SITE_COMPANY", "DouzeTech"),
  companyUrl: env("SITE_COMPANY_URL", "https://douzetech.com"),
  email: env("SITE_CONTACT_EMAIL", "furqan@douzetech.com"),
  country: env("SITE_COUNTRY", "Pakistan"),
});
export const POLICY_DATE = "16 December 2026";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Tags every public page puts in <head> so the browser tab shows the app icon. */
export const iconTags = `<link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">`;

const CSS = `:root{--ink:#14121a;--muted:#5d5870;--line:#e7e3ef;--bg:#fbfaff;--brand:#7c3aed;--brand2:#ec4899}
*{box-sizing:border-box}body{margin:0;font:16px/1.65 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:var(--bg)}
a{color:var(--brand)}a:hover{text-decoration:none}
header.top{position:sticky;top:0;z-index:5;background:rgba(251,250,255,.92);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
.wrap{max-width:1080px;margin:0 auto;padding:0 20px}
.bar{display:flex;align-items:center;gap:18px;height:64px}
.brand{display:flex;align-items:center;gap:10px;font-weight:800;font-size:18px;color:var(--ink);text-decoration:none}
.brand img{width:36px;height:36px;border-radius:9px}
nav{margin-left:auto;display:flex;gap:18px;align-items:center;flex-wrap:wrap}nav a{color:var(--muted);text-decoration:none;font-size:15px}nav a:hover{color:var(--ink)}
.btn{display:inline-block;padding:11px 20px;border-radius:10px;background:linear-gradient(135deg,var(--brand),var(--brand2));color:#fff!important;font-weight:700;text-decoration:none}
.btn.ghost{background:#fff;color:var(--ink)!important;border:1px solid var(--line)}
.hero{padding:72px 0 56px;display:grid;grid-template-columns:1.2fr .8fr;gap:40px;align-items:center}
.hero h1{font-size:clamp(32px,5vw,50px);line-height:1.1;margin:0 0 18px}.hero p{font-size:19px;color:var(--muted);margin:0 0 28px}
.hero .logo{width:100%;max-width:300px;justify-self:center;border-radius:22%;box-shadow:0 30px 60px -20px rgba(124,58,237,.45)}
section{padding:48px 0;border-top:1px solid var(--line)}section h2{font-size:30px;margin:0 0 8px}.lead{color:var(--muted);margin:0 0 28px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px}
.card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:22px}.card h3{margin:0 0 6px;font-size:17px}.card p{margin:0;color:var(--muted);font-size:15px}
ol.steps{counter-reset:s;list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px}
ol.steps li{counter-increment:s;background:#fff;border:1px solid var(--line);border-radius:14px;padding:22px}
ol.steps li:before{content:counter(s);display:inline-grid;place-items:center;width:30px;height:30px;border-radius:50%;background:var(--brand);color:#fff;font-weight:700;margin-bottom:10px}
details{background:#fff;border:1px solid var(--line);border-radius:12px;padding:14px 18px;margin:0 0 10px}summary{font-weight:700;cursor:pointer}
footer{border-top:1px solid var(--line);padding:32px 0;color:var(--muted);font-size:14px}footer .wrap{display:flex;gap:20px;flex-wrap:wrap;align-items:center}footer nav{margin-left:auto}
.doc{max-width:820px;padding:40px 20px 64px}.doc-head{display:flex;align-items:center;gap:16px;margin:0 0 8px}.doc-head img{width:64px;height:64px;border-radius:15px}
.doc h1{font-size:34px;margin:0;line-height:1.2}.doc h2{font-size:22px;margin:36px 0 8px}.doc h3{font-size:17px;margin:20px 0 6px}.meta{color:var(--muted);margin:0 0 28px}
.doc table{border-collapse:collapse;width:100%;font-size:15px}.doc td,.doc th{border:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top}.doc th{background:#f3f0fa}
.toc{background:#fff;border:1px solid var(--line);border-radius:12px;padding:14px 22px}.toc ol{margin:6px 0}
@media (max-width:760px){.hero{grid-template-columns:1fr}.hero .logo{max-width:160px;grid-row:1}nav .hide-sm{display:none}}`;

function page(title: string, body: string, description: string) {
  const s = site();
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(description)}">${iconTags}<meta name="theme-color" content="#7c3aed">
<meta property="og:title" content="${esc(title)}"><meta property="og:image" content="/icons/icon-512.png"><style>${CSS}</style></head><body>
<header class="top"><div class="wrap bar"><a class="brand" href="/"><img src="/icons/icon-192.png" alt="${esc(s.app)} app icon" width="36" height="36">${esc(s.app)}</a>
<nav><a class="hide-sm" href="/#features">Features</a><a class="hide-sm" href="/#platforms">Platforms</a><a class="hide-sm" href="/#faq">FAQ</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a class="btn" href="/login">Sign in</a></nav></div></header>
${body}
<footer><div class="wrap"><span><img src="/icons/icon-192.png" alt="" width="20" height="20" style="vertical-align:-4px;border-radius:5px"> © 2026 ${esc(s.company)}. ${esc(s.app)} is a product of <a href="${esc(s.companyUrl)}">${esc(s.company)}</a>.</span>
<nav><a href="/privacy">Privacy Policy</a><a href="/terms">Terms of Service</a><a href="mailto:${esc(s.email)}">${esc(s.email)}</a></nav></div></footer></body></html>`;
}

export function homePage() {
  const s = site();
  const a = esc(s.app), c = esc(s.company);
  return page(`${s.app}: plan, approve and publish short videos`, `<main>
<div class="wrap hero"><div><h1>Plan, approve and publish your brand's short videos.</h1>
<p>${a} is the content workspace from ${c}. It turns a brand's ideas into vertical videos, captions and posts, lets the owner approve each one, then publishes it to TikTok, Instagram and YouTube at the right time.</p>
<a class="btn" href="/login">Sign in to ${a}</a> <a class="btn ghost" href="mailto:${esc(s.email)}?subject=${encodeURIComponent(`${s.app} access`)}">Request access</a></div>
<img class="logo" src="/icons/icon-512.png" alt="${a} app icon" width="300" height="300"></div>

<section id="features"><div class="wrap"><h2>What ${a} does</h2><p class="lead">One place for a brand's short-video work, from the first idea to the published post.</p>
<div class="grid">
<div class="card"><h3>Brand brain</h3><p>Keep each brand's voice, audience, offers, fonts, colours and approved wording in one profile, so every video sounds like the brand.</p></div>
<div class="card"><h3>Content calendar</h3><p>Plan reels and posts around dates that matter to the brand, and see what is drafted, approved, scheduled and live.</p></div>
<div class="card"><h3>Video creation</h3><p>Build vertical videos from the brand's own footage, images, voice-over and music, with captions burned in and a cover image.</p></div>
<div class="card"><h3>Captions and hashtags</h3><p>Write platform-ready captions, titles and search words for each network, within each platform's length limits.</p></div>
<div class="card"><h3>Approval before posting</h3><p>Nothing is published until a person on the brand's team reviews the video, the caption and the TikTok settings and presses Approve.</p></div>
<div class="card"><h3>Library and results</h3><p>Every post keeps a row per platform with its live link or the reason it failed, and a failed platform can be retried on its own.</p></div>
</div></div></section>

<section id="how"><div class="wrap"><h2>How it works</h2><p class="lead">Three steps, with the brand owner in control at every step.</p>
<ol class="steps"><li><b>Connect your accounts.</b><br>Sign in to TikTok, Instagram or YouTube through each platform's own login page and grant only the permissions ${a} needs. You can disconnect at any time.</li>
<li><b>Create and review.</b><br>${a} prepares the video and caption. You choose who can see it on TikTok, whether comments, Duet and Stitch are allowed, and mark branded content where it applies.</li>
<li><b>Approve and publish.</b><br>When you press Approve, ${a} uploads the video to your account at the scheduled time, or sends it to your TikTok inbox as a draft for you to finish in the TikTok app.</li></ol></div></section>

<section id="platforms"><div class="wrap"><h2>Platforms</h2><p class="lead">${a} uses each platform's official API. We never ask for your platform passwords.</p>
<div class="grid">
<div class="card"><h3>TikTok</h3><p>Login Kit to connect your account (your account ID and display name), and the Content Posting API to post videos you approved directly to your profile or to your TikTok inbox as drafts. Your account's privacy options are read from TikTok before each post.</p></div>
<div class="card"><h3>Instagram and Facebook</h3><p>Publish reels and photo posts to a connected Instagram professional account or Facebook Page, and reply to comments you choose to automate.</p></div>
<div class="card"><h3>YouTube</h3><p>Upload Shorts and long videos with their titles, descriptions and thumbnails to a channel you connected.</p></div>
</div></div></section>

<section id="who"><div class="wrap"><h2>Who it is for</h2><p class="lead">${a} is used by ${c} and the businesses it works with: small brands, creators, agencies and local service companies that post short videos every week and want one place to plan, approve and publish them.</p>
<p>Access is by invitation. To get a workspace for your brand, email <a href="mailto:${esc(s.email)}">${esc(s.email)}</a>.</p></div></section>

<section id="faq"><div class="wrap"><h2>Questions</h2>
<details><summary>Will ${a} post anything without my approval?</summary><p>No. Every video waits for a person on your team to approve it. On TikTok you also choose the audience for each post, and you can send posts to your inbox as drafts instead.</p></details>
<details><summary>What do you do with my TikTok data?</summary><p>We store your TikTok account ID, display name and the access tokens TikTok gives us, only to publish the videos you approve and to show you their status. We don't sell it or use it for advertising. See the <a href="/privacy">Privacy Policy</a>.</p></details>
<details><summary>How do I disconnect TikTok?</summary><p>Press Disconnect on the brand's channel settings in ${a}, which deletes the stored tokens, or remove ${a} in the TikTok app under Settings and privacy, Security, Apps and services.</p></details>
<details><summary>Who runs ${a}?</summary><p>${a} is built and operated by ${c} (<a href="${esc(s.companyUrl)}">${esc(s.companyUrl.replace(/^https?:\/\//, ""))}</a>), a software company based in ${esc(s.country)}.</p></details>
</div></section></main>`, `${s.app} by ${s.company}: plan, approve and publish your brand's short videos to TikTok, Instagram and YouTube.`);
}

function doc(title: string, intro: string, body: string) {
  const s = site();
  return page(`${title} | ${s.app}`, `<main class="wrap doc"><div class="doc-head"><img src="/icons/icon-192.png" alt="${esc(s.app)} app icon" width="64" height="64"><div><div style="font-weight:700;color:var(--muted)">${esc(s.app)}</div><h1>${esc(title)}</h1></div></div>
<p class="meta">Effective date and last updated: ${POLICY_DATE}</p>${intro}${body}</main>`, `${title} for ${s.app}, operated by ${s.company}.`);
}

const whoWeAre = () => {
  const s = site();
  const a = esc(s.app), c = esc(s.company);
  return `<p><b>${a}</b> (the "<b>App</b>" or the "<b>Service</b>") is a web application at studio.douzetech.com for planning, creating, approving and publishing short videos and social media posts. It is owned and operated by <b>${c}</b>, a software development company based in ${esc(s.country)} (website <a href="${esc(s.companyUrl)}">${esc(s.companyUrl.replace(/^https?:\/\//, ""))}</a>, email <a href="mailto:${esc(s.email)}">${esc(s.email)}</a>).</p>
<p>In this document, "<b>${c}</b>", "<b>we</b>", "<b>us</b>" and "<b>our</b>" mean ${c}, the operator of ${a}. "<b>You</b>" and "<b>your</b>" mean the person or business that uses ${a}, including anyone who connects a TikTok, Instagram, Facebook, YouTube or LinkedIn account to it.</p>`;
};

export function privacyPage() {
  const s = site();
  const a = esc(s.app), c = esc(s.company), mail = `<a href="mailto:${esc(s.email)}">${esc(s.email)}</a>`;
  return doc("Privacy Policy", `${whoWeAre()}<p>This Privacy Policy explains what personal information ${a} collects, how we use and share it, how long we keep it, and the choices and rights you have. It applies to ${a} and to this website. ${c} is the data controller for the information described here.</p>
<div class="toc"><b>Contents</b><ol><li><a href="#collect">Information we collect</a></li><li><a href="#tiktok">TikTok data</a></li><li><a href="#use">How we use information</a></li><li><a href="#bases">Legal bases</a></li><li><a href="#share">How we share information</a></li><li><a href="#keep">How long we keep it</a></li><li><a href="#security">Security</a></li><li><a href="#rights">Your choices and rights</a></li><li><a href="#transfers">International transfers</a></li><li><a href="#cookies">Cookies</a></li><li><a href="#children">Children</a></li><li><a href="#changes">Changes</a></li><li><a href="#contact">Contact us</a></li></ol></div>`, `
<h2 id="collect">1. Information we collect</h2>
<h3>Information you give us</h3><ul><li><b>Account details</b>: your sign-in name and a hashed password for your ${a} workspace, and your email address if you give it to us for reports or alerts.</li>
<li><b>Brand content</b>: brand profiles, scripts, captions, images, video clips, voice recordings, music choices and other files you upload or write in ${a}.</li>
<li><b>Messages to us</b>: what you send when you email us for support or access.</li></ul>
<h3>Information from platforms you connect</h3><p>When you choose to connect a social media account, the platform sends us the information covered by the permissions you approve on its own login page:</p>
<ul><li><b>TikTok</b>: see section 2.</li><li><b>Instagram and Facebook (Meta)</b>: your professional account or Page ID, name and username, access tokens, and, for features you turn on, comments and messages on your posts so that ${a} can show or answer them.</li>
<li><b>YouTube (Google)</b>: your channel ID and title and OAuth tokens, used to upload videos you approve and to read their status. Our use of information received from Google APIs follows the Google API Services User Data Policy, including the Limited Use requirements.</li><li><b>LinkedIn</b>: your member or page ID, name and tokens, used to publish posts you approve.</li></ul>
<h3>Information collected automatically</h3><ul><li><b>Log data</b>: IP address, browser type, the pages and API endpoints requested, and the time of the request, used for security and to fix errors.</li><li><b>A session cookie</b> that keeps you signed in (see section 10).</li></ul>
<p>We do not ask for, and you should not upload, sensitive personal information such as health data or government ID numbers.</p>

<h2 id="tiktok">2. TikTok data</h2><p>${a} integrates with TikTok through TikTok for Developers (Login Kit and the Content Posting API). When you connect your TikTok account we receive and store:</p>
<table><tr><th>Data</th><th>TikTok permission</th><th>Why we use it</th></tr>
<tr><td>Your TikTok open ID (account identifier) and display name</td><td>user.info.basic</td><td>To show which TikTok account is connected to which brand, and to post to the right account.</td></tr>
<tr><td>Access token and refresh token</td><td>Granted when you authorise ${a}</td><td>To call TikTok on your behalf. Tokens are kept only in our server database, are never shown in the browser, and are revoked with TikTok and deleted when you disconnect.</td></tr>
<tr><td>Creator information: nickname, username, allowed privacy options, whether comments, Duet and Stitch are allowed, maximum video length</td><td>video.publish</td><td>To show you the correct choices before you approve a post and to respect your account's settings.</td></tr>
<tr><td>The video, caption and settings you approve; the publish ID and status TikTok returns</td><td>video.upload, video.publish</td><td>To upload the video you approved to your TikTok inbox as a draft or post it to your profile with the audience you chose, and to show you whether it succeeded.</td></tr></table>
<p>We use TikTok data only to provide these features to you. We do not sell TikTok data, use it for advertising or profiling, combine it with data from other sources to build profiles, or share it with anyone except as needed to run the Service (section 5). ${a} never posts to TikTok without your approval of that specific post. You can revoke our access at any time by pressing Disconnect in ${a} (which revokes our access with TikTok and deletes the stored tokens) or in the TikTok app under Settings and privacy, Security, Apps and services. Your use of TikTok is also governed by TikTok's own Terms of Service and Privacy Policy.</p>

<h2 id="use">3. How we use information</h2><ul><li>To provide ${a}: store your brand content, create videos and captions, schedule them and publish the posts you approve to the accounts you connected.</li>
<li>To show you the status and results of your posts, and to send reports or alerts you asked for.</li><li>To generate drafts of scripts, captions and images with AI tools when you use those features (section 5).</li>
<li>To keep the Service secure, prevent abuse, limit failed sign-ins and fix errors.</li><li>To answer your questions and support requests.</li><li>To comply with law and with the developer policies of the platforms we connect to.</li></ul>
<p>We do not sell personal information, and we do not use your content or platform data to train AI models.</p>

<h2 id="bases">4. Legal bases</h2><p>Where data protection laws such as the GDPR apply, we process personal information to perform our contract with you (providing the Service), on the basis of your consent (connecting a platform account, which you can withdraw by disconnecting it), for our legitimate interests in running a secure and reliable service, and to comply with legal obligations.</p>

<h2 id="share">5. How we share information</h2><ul><li><b>The platforms you connect</b>: when you approve a post, we send the video, caption and settings to that platform so it can be published. What happens there is governed by that platform's own terms and policies.</li>
<li><b>Service providers</b> who process data for us under contract and only on our instructions: our server hosting provider (a virtual private server where ${a} and its database run), email delivery for reports and alerts, and AI model providers (such as Anthropic and Google) that generate text, voice or images from the prompts and brand content you use in those features. We do not send your platform access tokens to AI providers.</li>
<li><b>People in your workspace</b> whom you allow to use ${a} for your brand.</li><li><b>Legal reasons</b>: if required by law, a court order or to protect the rights and safety of users, the public or ${c}.</li>
<li><b>Business transfer</b>: if ${c} is involved in a merger or sale, information may move to the new owner, who must keep this policy's protections.</li></ul>

<h2 id="keep">6. How long we keep it</h2><ul><li><b>Platform tokens</b>: until you disconnect the account, the platform revokes them or they expire. When you disconnect, we delete the tokens immediately.</li>
<li><b>Rendered videos</b>: deleted from our server after they are published, or when you delete the post.</li><li><b>Brand content and post history</b>: for as long as your workspace is active. When you ask us to close your workspace we delete it within 30 days, except where we must keep something by law.</li>
<li><b>Server logs</b>: up to 90 days.</li></ul>

<h2 id="security">7. Security</h2><p>${a} is served only over HTTPS. Passwords are stored as salted hashes, sign-in attempts are rate limited, sessions use secure HTTP-only cookies, and each workspace can see only its own brands. No method of storage or transmission is completely secure, but we work to protect your information and will notify you and the authorities where the law requires if a breach affects you.</p>

<h2 id="rights">8. Your choices and rights</h2><p>You can view and edit your brand content in ${a}, disconnect any platform account, and delete posts and files. Depending on where you live you may also have the right to access, correct, delete or export your personal information, to object to or restrict processing, and to withdraw consent. To use these rights, email ${mail}. We will answer within 30 days. You may also complain to your local data protection authority.</p>

<h2 id="transfers">9. International transfers</h2><p>${c} is based in ${esc(s.country)} and our servers and service providers may be in other countries. When we transfer personal information across borders we use appropriate safeguards, such as standard contractual clauses, where the law requires them.</p>

<h2 id="cookies">10. Cookies</h2><p>${a} uses one strictly necessary cookie to keep you signed in. We do not use advertising or third-party tracking cookies on ${a} or this website.</p>

<h2 id="children">11. Children</h2><p>${a} is a business tool and is not directed to children. You must be at least 18 years old to use it. We do not knowingly collect information from anyone under 18; if you believe a child has given us information, contact us and we will delete it.</p>

<h2 id="changes">12. Changes to this policy</h2><p>We may update this Privacy Policy. We will change the date at the top, and for material changes we will notify workspace owners by email or in ${a} before the change takes effect.</p>

<h2 id="contact">13. Contact us</h2><p>${c}, operator of ${a}<br>Email: ${mail}<br>Website: <a href="${esc(s.companyUrl)}">${esc(s.companyUrl)}</a></p>`);
}

export function termsPage() {
  const s = site();
  const a = esc(s.app), c = esc(s.company), mail = `<a href="mailto:${esc(s.email)}">${esc(s.email)}</a>`;
  return doc("Terms of Service", `${whoWeAre()}<p>These Terms of Service ("<b>Terms</b>") are an agreement between you and ${c} and govern your use of ${a} and this website. By signing in to or using ${a}, or connecting a platform account to it, you agree to these Terms and to our <a href="/privacy">Privacy Policy</a>. If you use ${a} for a business, you confirm you can accept these Terms for that business. If you do not agree, do not use ${a}.</p>`, `
<h2>1. The Service</h2><p>${a} lets you keep brand profiles, plan content, create videos, captions and images (including with AI tools), approve them and publish them to social media accounts you connect, such as TikTok, Instagram, Facebook, YouTube and LinkedIn. We may add, change or remove features over time.</p>

<h2>2. Eligibility and accounts</h2><ul><li>You must be at least 18 years old and able to form a binding contract.</li><li>Access to ${a} is by invitation from ${c}. Keep your sign-in details secret; you are responsible for activity in your workspace. Tell us at once at ${mail} if you think your account has been misused.</li>
<li>Give us accurate information and keep it up to date.</li></ul>

<h2>3. Connected platforms, including TikTok</h2><ul><li>When you connect a platform account you authorise ${a} to act for you on that platform within the permissions you grant, for example to post a video you approved to your TikTok account or your TikTok inbox.</li>
<li>${a} publishes a post only after you (or someone you allowed in your workspace) approves it. You are responsible for choosing the audience, interaction settings and any commercial content disclosure for each post, and for following each platform's terms, community guidelines and rules on branded content, including the <a href="https://www.tiktok.com/legal/terms-of-service">TikTok Terms of Service</a> and <a href="https://www.tiktok.com/community-guidelines">Community Guidelines</a>.</li>
<li>Platforms are run by third parties. We are not responsible for their availability, decisions (such as removing content or limiting an account) or changes to their APIs. You can disconnect any platform at any time in ${a} or in the platform's own settings.</li></ul>

<h2>4. Your content</h2><p>You keep all rights to the text, images, video, audio and other material you upload or create in ${a} ("<b>Your Content</b>"). You give ${c} a limited, non-exclusive, worldwide, royalty-free licence to host, store, copy, process, edit and transmit Your Content only to provide the Service to you, including sending it to the platforms you choose. This licence ends when Your Content is deleted from ${a}, except for copies that a platform already published at your request.</p>
<p>You confirm that you own or have permission to use Your Content, including any music, footage, likeness of people and trademarks in it, and that publishing it does not break any law or anyone's rights.</p>

<h2>5. AI-generated material</h2><p>Some features use AI models to suggest scripts, captions, voice-overs or images. AI output can be wrong or similar to other content. Review it before you approve a post; you are responsible for what you publish. Where a platform requires AI-generated content to be labelled, you agree to label it.</p>

<h2>6. Acceptable use</h2><p>You must not use ${a} to:</p><ul><li>publish content that is illegal, hateful, harassing, sexually explicit involving minors, violent, deceptive or that infringes intellectual property or privacy;</li><li>send spam, fake engagement, or automated posting that a platform forbids, or post to accounts you are not authorised to manage;</li>
<li>break or get around a platform's rate limits, security or terms;</li><li>try to access other workspaces, test or break the security of ${a}, or reverse engineer, overload or disrupt it;</li><li>resell or provide ${a} to others without our written permission.</li></ul>
<p>We may remove content or suspend access that breaks these rules.</p>

<h2>7. Fees</h2><p>Any fees for ${a} are agreed in writing between you and ${c} before you are charged. If no fee is agreed, your access is provided free of charge and may be limited or ended with notice.</p>

<h2>8. Our intellectual property</h2><p>${a}, its software, design, name and logo belong to ${c} or its licensors. Parts of the ${a} software are released as open source under their own licences, which govern that code. Apart from that, these Terms do not give you any rights in our intellectual property other than the right to use ${a} as described here. If you send us feedback, we may use it without obligation to you.</p>

<h2>9. Privacy</h2><p>Our <a href="/privacy">Privacy Policy</a> explains how we collect and use personal information, including data we receive from TikTok and other connected platforms.</p>

<h2>10. Suspension and termination</h2><p>You may stop using ${a} at any time and ask us to close your workspace by emailing ${mail}. We may suspend or end your access if you break these Terms, if a platform requires it, or if we stop offering ${a}; where reasonable we will give notice and a chance to export Your Content. Sections 4 (the part about your permissions), 5, 8, 11, 12, 13 and 14 survive termination.</p>

<h2>11. Disclaimers</h2><p>${a} is provided "as is" and "as available". To the extent the law allows, ${c} makes no warranties, express or implied, including of merchantability, fitness for a particular purpose and non-infringement. We do not promise that the Service will be uninterrupted or error-free, that any post will be accepted by a platform, or that content will reach a particular audience or result.</p>

<h2>12. Limitation of liability</h2><p>To the extent the law allows, ${c} will not be liable for indirect, incidental, special, consequential or punitive damages, or for lost profits, revenue, data or goodwill. Our total liability for any claim relating to ${a} is limited to the greater of the fees you paid us for ${a} in the 12 months before the claim and USD 100. Nothing in these Terms limits liability that cannot be limited by law.</p>

<h2>13. Indemnity</h2><p>You agree to defend and compensate ${c} against claims, losses and costs arising from Your Content, your use of ${a} or your breach of these Terms or of a platform's terms.</p>

<h2>14. Governing law and disputes</h2><p>These Terms are governed by the laws of ${esc(s.country)}. Before starting any formal dispute, contact us at ${mail} so we can try to resolve it informally within 30 days. If that fails, the courts of ${esc(s.country)} have jurisdiction, unless the law of the country where you live as a consumer gives you the right to bring proceedings there.</p>

<h2>15. Changes to these Terms</h2><p>We may update these Terms. We will change the date at the top, and for material changes we will notify workspace owners by email or in ${a} before they take effect. If you keep using ${a} after that, you accept the updated Terms.</p>

<h2>16. General</h2><p>These Terms and the Privacy Policy are the whole agreement between you and ${c} about ${a}. If a part is found unenforceable, the rest stays in effect. Our not enforcing a right is not a waiver. You may not transfer these Terms without our consent; we may transfer them with the business.</p>

<h2>17. Contact</h2><p>${c}, operator of ${a}<br>Email: ${mail}<br>Website: <a href="${esc(s.companyUrl)}">${esc(s.companyUrl)}</a></p>`);
}
