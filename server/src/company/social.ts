// The social team's work on one task: research → strategy → owner approves the plan → copy → design → review →
// owner approves each post → scheduled → results. A post the reviewer rejects goes back to whoever must fix it.
import fs from "node:fs";
import path from "node:path";
import { nanoid } from "nanoid";
import sharp from "sharp";
import type { Brand, Post } from "../../../shared/types.ts";
import type { CompanyRun, CompanyTask, OwnerQuestion, RoleId, TeamPost } from "../../../shared/company.ts";
import { fileUrlFor, nowIso, UPLOADS_DIR } from "../config.ts";
import * as db from "../db.ts";
import { addDays, atLocal, localDate } from "../dailyjobs-core.ts";
import { lintCopy } from "../copy.ts";
import { runAgent, type AgentJob } from "./agent.ts";
import { drawPost } from "./design.ts";
import { sha } from "./guard.ts";
import { roleName, SCHEMA, systemFor } from "./roles.ts";
import { createTask, enqueue, getTask, httpErr, latestDoc, listTasks, openJobs, saveDoc, say, today, updateTask } from "./store.ts";

const MAX_FIXES = 2;
const OWNER_ONLY = "Only you can do this"; // owner cards made before they became questions
const NEXT: Record<RoleId, string> = {
  researcher: "Researching the audience and competitors",
  strategist: "Planning the strategy and calendar",
  copywriter: "Writing the posts",
  designer: "Making the images",
  reviewer: "Checking the posts",
  analyst: "Reporting the results",
};
const brandOf = (t: CompanyTask): Brand => {
  const b = t.brandId && db.getBrand(t.brandId);
  if (!b) throw httpErr(400, "Choose a brand for this task first");
  return b;
};
const docText = (t: CompanyTask, kind: string) => latestDoc({ taskId: kind === "brief" ? undefined : t.id, brandId: t.brandId!, kind })?.text ?? "";

// ---------- moving a task along ----------
function handTo(taskId: string, role: RoleId, from: string, why = "") {
  updateTask(taskId, (t) => Object.assign(t, { status: "working", agent: role, nextStep: NEXT[role] }));
  say(taskId, from, `Now with the ${roleName(role)}${why ? `: ${why}` : ""}`, "handoff");
  enqueue(taskId, role);
}
function waitForOwner(taskId: string, nextStep: string) {
  const before = getTask(taskId);
  if (before.status === "waiting" && before.nextStep === nextStep) return;
  updateTask(taskId, (t) => Object.assign(t, { status: "waiting", agent: undefined, nextStep }));
  say(taskId, "Studio", `Waiting for you: ${nextStep}`, "approval");
}

/** Give a task to the social team (or carry on after a failure). */
export async function startSocial(taskId: string, by: string) {
  const t = getTask(taskId);
  if (t.ask || t.nextStep === OWNER_ONLY) throw httpErr(409, "Only you can answer this, so it can't go to the team");
  const brand = brandOf(t);
  if (openJobs().some((j) => j.taskId === t.id)) throw httpErr(409, "The team is already working on this");
  updateTask(t.id, (x) => Object.assign(x, { kind: "social", department: "social", postCount: Math.max(1, Math.min(10, x.postCount ?? 3)) }));
  if (!docText(t, "brief")) return waitForOwner(t.id, `Add the brief for ${brand.name}`);
  if (!docText(t, "research")) return handTo(t.id, "researcher", by);
  if (!t.posts) return handTo(t.id, "strategist", by);
  if (!t.planHash) return waitForOwner(t.id, "Approve the strategy and calendar");
  await advance(t.id);
}
/** A brief was saved: tasks that waited for it start. */
export async function briefSaved(brandId: string) {
  for (const t of listTasks().filter((x) => x.brandId === brandId && x.kind === "social" && x.status === "waiting" && !docText(x, "research"))) await startSocial(t.id, "Studio");
}

export const planText = (t: CompanyTask) =>
  `${docText(t, "strategy")}\n\n## Calendar\n${(t.posts ?? []).map((p) => `- ${p.plan.date} ${p.plan.time} · ${p.plan.pillar}: ${p.plan.idea}\n  Goal: ${p.plan.goal} · ${p.plan.cta}`).join("\n")}`;
export const planHash = (t: CompanyTask) => sha([t.id, planText(t)]);
export const planWaiting = (t: CompanyTask) => t.kind === "social" && t.status === "waiting" && !!t.posts && !t.planHash;

export async function approvePlan(taskId: string, seen: string) {
  const t = getTask(taskId);
  if (!planWaiting(t)) throw httpErr(409, "This plan isn't waiting for approval");
  if (planHash(t) !== seen) throw httpErr(409, "The plan changed since you opened it. Read the new version, then approve");
  updateTask(taskId, (x) => void (x.planHash = seen));
  say(taskId, "You", "Approved the strategy and calendar", "done");
  await advance(taskId);
}
export function sendBackPlan(taskId: string, by: string, note: string) {
  const t = getTask(taskId);
  if (!planWaiting(t)) throw httpErr(409, "This plan isn't waiting for approval");
  if (!note) throw httpErr(400, "Say what to change");
  saveDoc({ taskId, brandId: t.brandId!, kind: "plan-note", text: note, by });
  updateTask(taskId, (x) => void delete x.posts);
  handTo(taskId, "strategist", by, note.slice(0, 200));
}

const chains = new Map<string, Promise<unknown>>();
/** Look at where every post stands and give the task to whoever has the next step. One at a time per task. */
export function advance(taskId: string): Promise<void> {
  const run = (chains.get(taskId) ?? Promise.resolve()).catch(() => {}).then(() => step(taskId));
  chains.set(taskId, run);
  return run.finally(() => chains.get(taskId) === run && chains.delete(taskId)) as Promise<void>;
}
async function step(taskId: string) {
  let t = getTask(taskId);
  if (t.kind !== "social" || !t.posts || !t.planHash || ["done", "cancelled"].includes(t.status)) return;
  if (openJobs().some((j) => j.taskId === t.id && j.role !== "analyst")) return;
  for (const [state, role] of [["copy", "copywriter"], ["design", "designer"], ["review", "reviewer"]] as const) {
    const n = t.posts!.filter((p) => p.state === state).length;
    if (n) return handTo(t.id, role, "Studio", `${n} ${n === 1 ? "post" : "posts"}`);
  }
  // passed review: make the Studio post, which then waits for the owner
  for (const p of t.posts!.filter((x) => x.state === "approval" && !x.postId)) await makePost(t, p);
  // follow what the owner did with each post, here or on Studio's own pages
  t = updateTask(taskId, (x) => {
    for (const p of x.posts!.filter((y) => y.postId && ["approval", "scheduled"].includes(y.state))) {
      const post = db.getPost(p.postId!);
      p.state = !post || post.status === "draft" ? "dropped" : ["approved", "publishing", "posted"].includes(post.status) ? "scheduled" : "approval";
    }
  });
  const waiting = t.posts!.filter((p) => p.state === "approval").length;
  if (waiting) return waitForOwner(t.id, `Approve ${waiting} ${waiting === 1 ? "post" : "posts"}`);
  const live = t.posts!.filter((p) => p.state === "scheduled").map((p) => db.getPost(p.postId!)!);
  if (!live.length) return finish(t.id, "No posts were approved");
  const last = Math.max(...live.map((p) => Date.parse(p.scheduledAt ?? nowIso())));
  if (t.agent !== "analyst" || t.status !== "working") updateTask(t.id, (x) => Object.assign(x, { status: "working", agent: "analyst", nextStep: "Posts are scheduled. The Analyst reports a week after the last one" }));
  if (openJobs().some((j) => j.taskId === t.id)) return; // the report is already booked
  say(t.id, "Studio", `${live.length} ${live.length === 1 ? "post is" : "posts are"} approved and scheduled`, "done");
  enqueue(t.id, "analyst", new Date(last + 7 * 86400_000));
}
function finish(taskId: string, text: string) {
  const t = updateTask(taskId, (x) => Object.assign(x, { status: "done", agent: undefined, nextStep: "" }));
  say(taskId, "Studio", text, "done");
  return t;
}

async function makePost(t: CompanyTask, p: TeamPost) {
  const { createPhotoPost } = await import("../autopost-routes.ts");
  const at = atLocal(p.plan.date, { h: Number(p.plan.time.slice(0, 2)), mi: Number(p.plan.time.slice(3)) }, db.getSettings().timezone);
  const post = await createPhotoPost(t.brandId!, {
    mediaAssetIds: [p.design!.assetId],
    caption: p.copy!.caption,
    hook: p.copy!.hook,
    hashtags: p.copy!.hashtags,
    altText: p.design!.altText,
    title: p.copy!.hook,
    scheduledAt: at.getTime() > Date.now() ? at.toISOString() : undefined,
  });
  db.updatePost(post.id, (x: Post) => void (x.companyTaskId = t.id));
  if (post.status !== "ready") throw httpErr(502, `The image for “${p.copy!.hook}” couldn't be prepared: ${post.error ?? post.status}`);
  updateTask(t.id, (x) => void (x.posts!.find((y) => y.key === p.key)!.postId = post.id));
}

/** The owner wants a post changed: the copywriter redoes it, and it goes through design and review again. */
export async function sendBackPost(post: Post, by: string, note: string) {
  if (!note) throw httpErr(400, "Say what to change");
  const t = getTask(post.companyTaskId!);
  const p = t.posts?.find((x) => x.postId === post.id);
  if (!p) throw httpErr(409, "This post is no longer part of its task");
  updateTask(t.id, (x) => Object.assign(x.posts!.find((y) => y.key === p.key)!, { state: "copy", note: `The owner asked: ${note}`, fixes: 0, postId: undefined }));
  db.deletePostRow(post.id);
  say(t.id, by, `Sent back “${post.title}”: ${note}`, "handoff");
  await advance(t.id);
}

// ---------- what each role is given, and what happens with its work ----------
function askedBefore(brandId: string): string {
  const list = listTasks().filter((x) => x.brandId === brandId && (x.ask || x.nextStep === OWNER_ONLY)).slice(0, 30);
  return list.length ? `<asked_before>\n${list.map((x) => `- ${x.title} ${x.answer ? `The owner answered: ${x.answer}` : x.status === "cancelled" ? "(the owner said this isn't needed)" : "(waiting for the owner)"}`).join("\n")}\n</asked_before>` : "";
}
function brandContext(b: Brand, t: CompanyTask): string {
  const recent = db.listPosts({ brandId: b.id }).filter((p) => ["posted", "approved"].includes(p.status) && p.companyTaskId !== t.id).slice(0, 12);
  return [
    `Today is ${today()} (${db.getSettings().timezone}).`,
    `<brand>\nName: ${b.name}\nWebsite: ${b.website ?? "unknown"}\nInstagram: ${b.instagramHandle ?? "unknown"}\n${b.brain ? JSON.stringify(b.brain) : "Brand details haven't been analysed in Studio"}\n</brand>`,
    `<brief>\n${docText(t, "brief")}\n</brief>`,
    `<task>\n${t.title}\n${t.detail}\n</task>`,
    askedBefore(b.id),
    recent.length ? `<recent_posts>\n${recent.map((p) => `- ${p.scheduledAt?.slice(0, 10) ?? ""} ${p.hook || p.title}`).join("\n")}\n</recent_posts>` : "",
  ].filter(Boolean).join("\n\n");
}
const need = (ok: unknown, msg: string) => {
  if (!ok) throw new Error(msg);
};
const keyed = <T extends { key: string }>(posts: T[], want: TeamPost[]): T[] => {
  for (const w of want) need(posts.filter((p) => p.key === w.key).length === 1, `Give exactly one entry for post ${w.key}`);
  return posts.filter((p) => want.some((w) => w.key === p.key));
};
const imageAssets = (brandId: string) => db.listAssets(brandId).filter((a) => a.kind === "image" && a.source !== "company" && fs.existsSync(a.path));

async function jobFor(t: CompanyTask, role: RoleId): Promise<AgentJob<any> | undefined> {
  const b = brandOf(t);
  const ctx = brandContext(b, t);
  const base = { system: systemFor(role), schema: SCHEMA[role] };
  const research = `<research>\n${docText(t, "research")}\n</research>`;
  const strategy = `<strategy>\n${docText(t, "strategy")}\n</strategy>`;
  const mine = (state: TeamPost["state"]) => (t.posts ?? []).filter((p) => p.state === state);
  const doc = (w: any) => (need(String(w.document).trim().length > 200, "The document is too short to be useful"), w);

  if (role === "researcher") return { ...base, web: { searches: 4, fetches: 4 }, prompt: ctx, check: doc };

  if (role === "strategist") {
    const from = addDays(today(), 3);
    const until = addDays(today(), 45);
    const note = docText(t, "plan-note");
    return {
      ...base,
      prompt: `${ctx}\n\n${research}${note ? `\n\n<previous_plan>\n${docText(t, "strategy")}\n</previous_plan>\n<owner_asked_for>\n${note}\n</owner_asked_for>` : ""}\n\nPlan exactly ${t.postCount} posts, on dates from ${from} to ${until}.`,
      check: (w) => {
        doc(w);
        need(w.calendar.length === t.postCount, `Plan exactly ${t.postCount} posts`);
        for (const c of w.calendar) {
          need(/^\d{4}-\d\d-\d\d$/.test(c.date) && c.date >= from && c.date <= until && addDays(c.date, 0) === c.date, `${c.date} isn't a date from ${from} to ${until}`);
          need(/^([01]\d|2[0-3]):[0-5]\d$/.test(c.time), `${c.time} isn't a time like 18:30`);
        }
        return w;
      },
    };
  }

  if (role === "copywriter") {
    const todo = mine("copy");
    return {
      ...base,
      prompt: `${ctx}\n\n${research}\n\n${strategy}\n\nWrite these posts:\n${JSON.stringify(todo.map((p) => ({ ...p.plan, ...(p.copy ? { currentVersion: p.copy } : {}), ...(p.note ? { change: p.note } : {}) })), null, 1)}`,
      check: (w) => {
        const posts = keyed<any>(w.posts, todo);
        for (const p of posts) {
          need(p.hook.trim() && p.caption.trim().length >= 40 && p.caption.length <= 2000, `${p.key}: the caption must have 40 to 2,000 characters`);
          need(p.imageHeadline.trim() && p.imageHeadline.length <= 60, `${p.key}: the image headline must have 1 to 60 characters`);
          need(p.imageText.length <= 130, `${p.key}: the image text must have at most 130 characters`);
          need(p.hashtags.length <= 3, `${p.key}: use at most 3 hashtags`);
          const lint = lintCopy(`${p.imageHeadline}\n${p.caption}`);
          need(lint.clean, `${p.key}: rewrite these phrases: ${lint.issues.map((i) => `${i.phrase} (${i.why})`).join("; ")}`);
        }
        return { ...w, posts };
      },
    };
  }

  if (role === "designer") {
    const todo = mine("design");
    const photos = imageAssets(b.id).slice(0, 8);
    const images = await Promise.all(photos.map(async (a) => ({ label: `Photo ${a.id} (${a.originalName})`, jpeg: await sharp(a.path).rotate().resize(400, 400, { fit: "inside" }).flatten({ background: "#fff" }).jpeg().toBuffer() })));
    return {
      ...base,
      images,
      preview: (w) => w.posts.map((p: any) => ({ label: `Image for ${p.key}`, jpeg: p.jpeg })),
      prompt: `${ctx}\n\n${photos.length ? "The brand's own photos are attached." : "The brand has no photos in its library, so don't use the photo layout."}${b.brain?.colors ? "" : " The brand's colours aren't known, so use the dark and light tones."}\n\nDesign these posts:\n${JSON.stringify(todo.map((p) => ({ key: p.key, headline: p.copy!.imageHeadline, text: p.copy!.imageText, idea: p.plan.idea, ...(p.note ? { change: p.note, currentVersion: p.design } : {}) })), null, 1)}`,
      check: async (w) => {
        const posts = keyed<any>(w.posts, todo);
        const out = [];
        for (const d of posts) {
          const photo = d.layout === "photo" ? photos.find((a) => a.id === d.photoId) : undefined;
          need(d.layout !== "photo" || photo, `${d.key}: choose one of the attached photos by its id, or another layout`);
          need(d.altText.trim(), `${d.key}: write the alt text`);
          const c = todo.find((p) => p.key === d.key)!.copy!;
          out.push({ ...d, jpeg: await drawPost({ headline: c.imageHeadline, text: c.imageText, brandName: b.name, colors: b.brain?.colors, layout: d.layout, tone: d.tone, photo: photo?.path }) });
        }
        return { ...w, posts: out };
      },
    };
  }

  if (role === "reviewer") {
    const todo = mine("review");
    const images = await Promise.all(todo.map(async (p) => ({ label: `Image for ${p.key}`, jpeg: await sharp(db.getAsset(p.design!.assetId)!.path).resize(720).jpeg({ quality: 85 }).toBuffer() })));
    return {
      ...base,
      images,
      web: { searches: 3, fetches: 5 },
      prompt: `${ctx}\n\n${strategy}\n\nReview these posts (their images are attached):\n${JSON.stringify(todo.map((p) => ({ key: p.key, plan: p.plan, copy: p.copy, altText: p.design!.altText })), null, 1)}`,
      check: (w) => {
        const posts = keyed<any>(w.posts, todo);
        for (const p of posts) need(p.notes.trim(), `${p.key}: say what you checked`);
        return { ...w, posts };
      },
    };
  }

  // analyst: only with posts that really went out
  const posted = (t.posts ?? []).map((p) => p.postId && db.getPost(p.postId)).filter((p): p is Post => !!p && p.status === "posted");
  if (!posted.length) return undefined;
  let insights: unknown = "unknown: Instagram results couldn't be read";
  try {
    insights = await (await import("../instagram.ts")).getInsights(b.id);
  } catch (e: any) {
    insights = `unknown: ${e?.message ?? e}`;
  }
  return { ...base, prompt: `${ctx}\n\n${strategy}\n\n<posts>\n${JSON.stringify(posted.map((p) => ({ hook: p.hook, postedAt: p.postedAt, link: p.igPermalink, mediaId: p.igMediaId })))}\n</posts>\n<results>\n${JSON.stringify(insights)}\n</results>`, check: doc };
}

/** Do one role's work. Returns a one-line result for the log. */
export async function work(run: CompanyRun, stillMine: () => boolean): Promise<string> {
  const { role, taskId } = run;
  let t = getTask(taskId);
  const name = roleName(role);
  const job = await jobFor(t, role);
  if (!job) {
    finish(taskId, "None of the approved posts has been published, so there are no results to report");
    return "No published posts to report on";
  }
  const { check } = job;
  job.check = (x) => {
    for (const q of x.questions) cleanQuestion(q); // the agent hears what's wrong and fixes it
    return check(x);
  };
  const w = await runAgent(run, job, stillMine);
  if (!stillMine()) throw httpErr(409, "This run was cancelled");
  t = getTask(taskId);
  const brandId = t.brandId!;
  const save = (kind: string, text: string) => saveDoc({ taskId, brandId, kind, text, by: name });
  const post = (key: string, x: CompanyTask) => x.posts!.find((p) => p.key === key)!;

  if (role === "researcher") save("research", w.document);
  if (role === "strategist") {
    save("strategy", w.document);
    updateTask(taskId, (x) => {
      delete x.planHash;
      x.posts = w.calendar
        .sort((a: any, b: any) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`))
        .map((c: any, i: number): TeamPost => ({ key: `p${i + 1}`, plan: { ...c, key: `p${i + 1}` }, state: "copy", fixes: 0 }));
    });
  }
  if (role === "copywriter")
    updateTask(taskId, (x) => {
      for (const { key, ...c } of w.posts) Object.assign(post(key, x), { copy: { ...c, hashtags: c.hashtags.map((h: string) => h.replace(/^#/, "")) }, state: "design" });
    });
  if (role === "designer") {
    const dir = path.join(UPLOADS_DIR, brandId);
    fs.mkdirSync(dir, { recursive: true });
    for (const d of w.posts) {
      const file = path.join(dir, `team-${nanoid(10)}.jpg`);
      fs.writeFileSync(file, d.jpeg);
      const asset = db.saveAsset({ id: nanoid(12), brandId, kind: "image", url: fileUrlFor(file), path: file, originalName: `${d.key}.jpg`, mime: "image/jpeg", size: d.jpeg.length, createdAt: nowIso(), source: "company" });
      updateTask(taskId, (x) => {
        const p = post(d.key, x);
        const old = p.design && db.getAsset(p.design.assetId); // the image this one replaces
        if (old) {
          db.deleteAssetRow(old.id);
          fs.rmSync(old.path, { force: true });
        }
        Object.assign(p, { design: { layout: d.layout, tone: d.tone, photoAssetId: d.photoId || undefined, altText: d.altText, assetId: asset.id, imageUrl: asset.url }, state: "review" });
        delete p.note;
      });
    }
  }
  if (role === "reviewer") {
    const held: { text: string; p: TeamPost }[] = [];
    updateTask(taskId, (x) => {
      for (const r of w.posts) {
        const p = post(r.key, x);
        p.review = r.notes;
        if (r.verdict === "pass") p.state = "approval";
        else if (p.fixes >= MAX_FIXES) {
          p.state = "held";
          held.push({ text: `${p.copy!.hook}: ${r.notes}`, p });
        } else Object.assign(p, { state: r.fixBy === "designer" ? "design" : "copy", note: `The reviewer asked: ${r.notes}`, fixes: p.fixes + 1 });
      }
    });
    for (const h of held) {
      say(taskId, name, `Held back after ${MAX_FIXES} fixes: ${h.text}`, "failed");
      askOwner(t, {
        question: `The Reviewer held back the post “${h.p.copy!.hook}”. Should the team try again?`.slice(0, 200),
        about: `${h.p.copy!.caption}\n\nWhy it was held back: ${h.p.review}`, link: "", yes: "Yes, try again", no: "No, leave it out", retry: { taskId, key: h.p.key },
      }, name);
    }
    save("review", w.posts.map((r: any) => `- **${r.key}: ${r.verdict}.** ${r.notes}`).join("\n"));
  }
  if (role === "analyst") save("report", w.document);

  say(taskId, name, w.summary, "done");
  for (const q of w.questions.slice(0, 3)) askOwner(t, cleanQuestion(q), name);
  return w.summary;
}

/** Where the task goes once the role's job is closed. */
export async function afterWork(taskId: string, role: RoleId) {
  const t = getTask(taskId);
  if (t.status === "done" || t.status === "cancelled") return;
  if (role === "researcher") return handTo(taskId, "strategist", roleName(role));
  if (role === "strategist") return waitForOwner(taskId, "Approve the strategy and calendar");
  if (role !== "analyst") return advance(taskId);
  finish(taskId, "Finished: the results are in the report");
  if (t.repeat) {
    const next = createTask({ title: t.title, detail: t.detail, brandId: t.brandId, department: "social", kind: "social", postCount: t.postCount });
    updateTask(next.id, (x) => void (x.repeat = true));
    await startSocial(next.id, "Studio");
  }
}

// ---------- questions only the owner can answer ----------
export function cleanQuestion(q: any): OwnerQuestion {
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const c = { question: str(q?.question, 200), about: str(q?.about, 4000), link: str(q?.link, 500), yes: str(q?.yes, 40) || "Yes, that's right", no: str(q?.no, 40) || "No, change it" };
  if (!c.question.endsWith("?")) throw httpErr(400, "Write the question as one plain question that ends with ?");
  if (c.link && !/^https?:\/\/\S+$/i.test(c.link)) throw httpErr(400, "The question's link must be a full web address, or empty");
  if (!c.about && !c.link) throw httpErr(400, "Quote the text the question is about, or give a link to it");
  return c;
}
function askOwner(from: CompanyTask, ask: OwnerQuestion, by: string) {
  if (listTasks().some((t) => t.brandId === from.brandId && t.title === ask.question && (t.status === "waiting" || !ask.retry))) return;
  const t = createTask({ title: ask.question, detail: `From: ${from.title}`, brandId: from.brandId, department: "social", status: "waiting", nextStep: "Answer this question" });
  updateTask(t.id, (x) => void (x.ask = ask));
  say(t.id, by, "Asked you a question", "approval");
}
export async function answerQuestion(id: string, yes: boolean, note: string, by: string) {
  const { ask, status } = getTask(id);
  if (!ask || status !== "waiting") throw httpErr(409, "This question isn't waiting for an answer");
  if (!yes && !note && !ask.retry) throw httpErr(400, "Write what it should be");
  const answer = [yes ? ask.yes : ask.no, note].filter(Boolean).join(": ");
  if (yes && ask.retry) {
    const { taskId, key } = ask.retry;
    const from = getTask(taskId);
    const p = from.posts?.find((x) => x.key === key);
    if (from.status === "cancelled" || p?.state !== "held") throw httpErr(409, "This post is no longer held back, so there is nothing to try again");
    updateTask(taskId, (x) => {
      Object.assign(x.posts!.find((y) => y.key === key)!, { state: "copy", fixes: 0, note: `The reviewer asked: ${p.review}` });
      x.status = "working";
    });
  }
  const t = updateTask(id, (x) => Object.assign(x, { answer, status: "done", nextStep: "" }));
  say(id, by, answer, "done");
  if (yes && ask.retry) await advance(ask.retry.taskId);
  return t;
}
