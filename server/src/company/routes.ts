// /api/company: owner only (accounts.ts). Reading and adding tasks also works with the owner's API token; approvals,
// settings, secrets and anything that starts spending need the signed-in dashboard.
import type { Express, Request } from "express";
import { DEPARTMENTS, type CompanySettings, type CompanyState, type CompanyTask } from "../../../shared/company.ts";
import * as db from "../db.ts";
import { dashboardOnly } from "../engage.ts";
import { mailProvider } from "../digest-email.ts";
import { alertOwner, approvalEmailTick, approve, emailProblem, onDecided, ownerEmail, pendingApprovals, reject, setOwnerEmail } from "../approvals.ts";
import { llmMode } from "../llm.ts";
import { cloneHistory, githubRepo, githubToken, setGithubRepo, syncClones, clonesTick } from "../github-clones.ts";
import { workerMode } from "../cloud-config.ts";
import { reportSettings, reportTick, setReport } from "./daily-report.ts";
import { addEbook, deleteEbook, ebookFile, ebooks, editEbook, recoverEbooks, rewriteEbook, sampleFile } from "./ebooks.ts";
import { orderTick } from "./ebook-orders.ts";
import { addIdea, changeIdea, deleteIdea, ideas, improvements, liveTick, orderIdeas, reportIdea, takeIdea } from "./ideas.ts";
import { importTasks, parseTasks } from "./import.ts";
import { blocked, onFailure, pump, startCompany } from "./queue.ts";
import { ROLES } from "./roles.ts";
import { advance, answerQuestion, briefSaved, cleanQuestion, startSocial } from "./social.ts";
import { disconnectMail, editDraft, mailTick, mailView, recoverMail, retryMail, saveMailSettings, sortOlder, unbar } from "./mailbox.ts";
import { autoNext, autoSend, autoTick, mxTick, outreachFirst, queue, retryWriting, startRewrite } from "./outreach-auto.ts";
import { getUser } from "../accounts.ts";
import { deliverabilityTick } from "./deliverability.ts";
import { ukTick } from "./uk-register.ts";
import { readEmail, sendEmail, sentLog } from "./send-email.ts";
import { healthTick, issues, nextIssue, onAlert, reportIssue } from "./health.ts";
import { findPeople, markPerson, people, peopleSettings, peopleStats, peopleTick, savePeopleSettings, PEOPLE_COUNTRIES } from "./linkedin-people.ts";
import { draftNote, jobPosts, jobSettings, jobTick, findJobPosts, markJob, saveJobSettings } from "./job-posts.ts";
import { all as allLeads, changeLead, put as putLead, importLeads, lead, leads, outreachTick, recoverOutreach, redoDrafts, saveOutreach, wantDrafts } from "./outreach.ts";
import { clearMarket, filterOf, forLeads, linkLead, market, SIGNALS } from "./businesses.ts";
import { nanoid } from "nanoid";
import type { Lead } from "../../../shared/company.ts";
import * as s from "./store.ts";
import { listJobs, startJob } from "../core/jobs.ts";

const id = (req: Request) => String(req.params.id);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const brandId = (v: unknown): string | undefined => {
  if (!v) return undefined;
  const b = db.getBrand(String(v));
  if (!b) throw s.httpErr(404, "Brand not found");
  return b.id;
};
const department = (v: unknown): CompanyTask["department"] => {
  if (!DEPARTMENTS.includes(v as any)) throw s.httpErr(400, "Unknown department");
  return v as CompanyTask["department"];
};
const owner = (req: Request) => (dashboardOnly(req), "You");

async function state(): Promise<CompanyState> {
  const tasks = s.listTasks();
  const jobs = s.openJobs();
  const mine = new Set(tasks.map((t) => t.id));
  return {
    tasks,
    events: s.events(undefined, 80).filter((e) => !e.taskId || mine.has(e.taskId)),
    roles: ROLES.map((r) => {
      const j = jobs.find((x) => x.role === r.id && x.status === "running") ?? jobs.find((x) => x.role === r.id && x.runAfter <= new Date().toISOString());
      return { ...r, status: j ? (j.status === "running" ? "working" : "queued") : "idle", taskTitle: tasks.find((t) => t.id === j?.taskId)?.title };
    }),
    approvals: (await pendingApprovals()).length,
    paused: s.paused(),
    blocked: blocked(),
    runsOn: db.companyView(() => llmMode()),
    spentToday: s.spentOn(),
    dailyLimit: s.dailyLimit(),
    queue: jobs.filter((j) => j.status === "queued").length,
    usage: s.claudeUsage(),
  };
}
const settings = (): CompanySettings => ({
  paused: s.paused(), dailyLimit: s.dailyLimit(), email: ownerEmail(), emailReady: !emailProblem(), emailMissing: mailProvider().missing, emailError: db.getSetting("companyEmailError"),
  runsOn: db.companyView(() => llmMode()), githubRepo: githubRepo(), githubTokenSet: !!githubToken(), model: db.companyView(() => db.getSettings().anthropicModel), timezone: db.timezone(), ...reportSettings(),
});

export function registerCompanyRoutes(app: Express) {
  app.get("/api/company", async (_req, res) => res.json(await state()));

  // ----- tasks -----
  app.post("/api/company/tasks", async (req, res) => {
    const b = req.body ?? {};
    const title = text(b.title, 200);
    if (!title) throw s.httpErr(400, "Write what needs doing");
    if (b.team) dashboardOnly(req); // agents cost money
    if (b.team && !b.brandId) throw s.httpErr(400, "Choose a brand for the social team");
    let t = s.createTask({ title, detail: text(b.detail, 8000), brandId: brandId(b.brandId), department: b.team ? "social" : department(b.department ?? "general"), postCount: Math.round(Number(b.postCount)) || 3 });
    if (b.repeat === true) t = s.updateTask(t.id, (x) => void (x.repeat = true));
    s.say(t.id, "You", "Added this task");
    if (b.team) await startSocial(t.id, "You");
    res.status(201).json(s.getTask(t.id));
  });
  app.get("/api/company/tasks/:id", (req, res) => {
    const t = s.getTask(id(req));
    res.json({ task: t, events: s.events(t.id, 200), runs: s.listRuns(t.id), docs: s.taskDocs(t.id) });
  });
  app.patch("/api/company/tasks/:id", (req, res) => {
    const by = owner(req);
    const b = req.body ?? {};
    const cur = s.getTask(id(req));
    const t = s.updateTask(cur.id, (x) => {
      if (b.title !== undefined) x.title = text(b.title, 200) || x.title;
      if (b.detail !== undefined) x.detail = text(b.detail, 8000);
      if (b.department !== undefined) x.department = department(b.department);
      if (b.brandId !== undefined) {
        if (x.kind === "social") throw s.httpErr(409, "The team has started, so the brand can't change");
        x.brandId = brandId(b.brandId);
      }
      if (b.ask !== undefined) {
        if (x.kind === "social") throw s.httpErr(409, "The team has this task, so it can't become a question");
        x.ask = cleanQuestion(b.ask);
        Object.assign(x, { title: x.ask.question, status: "waiting", nextStep: "Answer this question" });
      }
      if (b.repeat !== undefined) x.repeat = b.repeat === true;
      if (["todo", "waiting", "done", "cancelled"].includes(b.status)) Object.assign(x, { status: b.status, agent: undefined, nextStep: "" });
    });
    if (["done", "cancelled"].includes(b.status)) {
      s.cancelJobs(t.id);
      s.say(t.id, by, b.status === "done" ? "Marked as done" : "Cancelled", b.status === "done" ? "done" : "info");
    }
    res.json(t);
  });
  app.post("/api/company/tasks/:id/start", async (req, res) => {
    const by = owner(req);
    await startSocial(id(req), by);
    res.json(s.getTask(id(req)));
  });

  app.post("/api/company/tasks/:id/answer", async (req, res) => {
    const by = owner(req);
    if (typeof req.body?.yes !== "boolean") throw s.httpErr(400, "Choose an answer");
    res.json(await answerQuestion(id(req), req.body.yes, text(req.body.note, 2000), by));
  });

  // ----- briefs and imports (private server data) -----
  app.get("/api/company/briefs/:id", (req, res) => {
    const b = brandId(id(req))!;
    res.json(s.latestDoc({ brandId: b, kind: "brief" }) ?? null);
  });
  app.put("/api/company/briefs/:id", async (req, res) => {
    const by = owner(req);
    const b = brandId(id(req))!;
    const t = text(req.body?.text, 40_000);
    if (t.length < 40) throw s.httpErr(400, "Write a few sentences about the business, its audience and what to avoid");
    const d = s.saveDoc({ brandId: b, kind: "brief", text: t, by });
    await briefSaved(b);
    res.json(d);
  });
  app.post("/api/company/import", (req, res) => {
    const by = owner(req);
    const t = text(req.body?.text, 400_000);
    res.json(req.body?.confirm === true ? { imported: importTasks(t, by) } : parseTasks(t));
  });

  // ----- approvals -----
  app.get("/api/company/approvals", async (_req, res) => res.json(await pendingApprovals()));
  app.post("/api/company/approvals/:source/:id/approve", async (req, res) => {
    const by = dashboardOnly(req);
    await approve(String(req.params.source), id(req), req.body?.contentHash, by);
    res.json(await pendingApprovals());
  });
  app.post("/api/company/approvals/:source/:id/reject", async (req, res) => {
    const by = owner(req);
    await reject(String(req.params.source), id(req), by, text(req.body?.note, 2000) || undefined);
    res.json(await pendingApprovals());
  });
  // after any decision, in either inbox, the agent team moves its waiting tasks on
  onDecided(async () => {
    for (const t of s.listTasks()) if (t.status === "waiting" && t.planHash) await advance(t.id);
  });

  // ----- ideas: the developer job reads, takes and reports with the owner's token; everything else needs the dashboard -----
  app.get("/api/company/ideas", (_req, res) => res.json(ideas()));
  app.post("/api/company/ideas/next", (_req, res) => res.json({ idea: takeIdea() }));
  app.post("/api/company/ideas/report", (req, res) => res.json(reportIdea(req.body ?? {})));
  app.get("/api/company/improvements", (req, res) => res.json(improvements(Math.min(90, Math.max(1, Number(req.query.days) || 14)))));
  app.post("/api/company/ideas", (req, res) => {
    owner(req);
    addIdea(req.body?.text);
    res.status(201).json(ideas());
  });
  app.put("/api/company/ideas/order", (req, res) => {
    owner(req);
    orderIdeas(req.body?.ids);
    res.json(ideas());
  });
  app.patch("/api/company/ideas/:id", (req, res) => {
    owner(req);
    changeIdea(id(req), req.body ?? {});
    res.json(ideas());
  });
  app.delete("/api/company/ideas/:id", (req, res) => {
    owner(req);
    deleteIdea(id(req));
    res.json(ideas());
  });

  // ----- e-books -----
  app.get("/files/ebooks/:id.pdf", async (req, res) => {
    const pdf = await sampleFile(id(req));
    res.type("application/pdf").set("Cache-Control", "public, max-age=300").send(pdf);
  }); // public, for the sample only
  app.get("/api/company/ebooks", (_req, res) => res.json(ebooks()));
  app.get("/api/company/ebooks/:id/pdf", async (req, res) => {
    const f = await ebookFile(id(req));
    res.type("application/pdf").set("Cache-Control", "no-store").set("X-Frame-Options", "SAMEORIGIN").set("Content-Disposition", `${req.query.download ? "attachment" : "inline"}; filename="${f.name}"`).send(f.pdf);
  });
  app.post("/api/company/ebooks", async (req, res) => {
    owner(req);
    await addEbook(req.body ?? {});
    res.status(201).json(ebooks());
  });
  app.post("/api/company/ebooks/:id/retry", (req, res) => {
    owner(req);
    rewriteEbook(id(req));
    res.json(ebooks());
  });
  app.patch("/api/company/ebooks/:id", async (req, res) => {
    owner(req);
    await editEbook(id(req), req.body ?? {});
    res.json(ebooks());
  });
  app.delete("/api/company/ebooks/:id", (req, res) => {
    owner(req);
    deleteEbook(id(req));
    res.json(ebooks());
  });

  // ----- agents, settings, GitHub -----
  app.get("/api/company/runs", (_req, res) => {
    const mine = new Map(s.listTasks().map((t) => [t.id, t.title]));
    res.json(s.listRuns().filter((r) => mine.has(r.taskId)).map((r) => ({ ...r, taskTitle: mine.get(r.taskId) })));
  });
  app.get("/api/company/settings", (_req, res) => res.json(settings()));
  app.patch("/api/company/settings", (req, res) => {
    const b = req.body ?? {};
    if (!(b.paused === true && Object.keys(b).length === 1)) dashboardOnly(req); // anyone with the owner's token may stop the agents
    if (b.dailyLimit !== undefined) {
      const n = Number(b.dailyLimit);
      if (!Number.isFinite(n) || n < 0 || n > 200) throw s.httpErr(400, "Choose a daily limit from $0 to $200");
      db.setSetting("companyDailyLimit", String(n));
      s.releaseBudgetWaits();
    }
    if (b.email !== undefined) setOwnerEmail(b.email);
    setReport(b);
    if (b.githubRepo !== undefined) setGithubRepo(b.githubRepo);
    if (typeof b.githubToken === "string") db.setSetting("githubTrafficToken", b.githubToken.trim());
    if (typeof b.paused === "boolean" && b.paused !== s.paused()) {
      db.setSetting("companyPaused", String(b.paused));
      s.say(undefined, "You", b.paused ? "Paused all agents" : "Resumed the agents");
      pump();
    }
    res.json(settings());
  });
  // ----- mailbox: reading (and the do-not-email list) works with the owner's token, everything else needs the dashboard -----
  app.get("/api/company/mail", (_req, res) => res.json(mailView()));
  // sessions send email from the owner's mailbox here (owner's token), instead of a webmail page: checked and logged
  app.post("/api/company/mail/send", async (req, res) => res.json(await sendEmail(readEmail(req.body, String(req.header("x-actor") || "A session").slice(0, 60)))));
  app.get("/api/company/mail/sent-by-sessions", (_req, res) => res.json(sentLog()));
  // ----- the monitor's issues, and the fixer (its own token, see hosted.ts) -----
  app.get("/api/company/issues", (_req, res) => res.json(issues()));
  app.post("/api/fixer/next", (_req, res) => {
    const wait = db.outsideUser(() => outreachFirst()); // sales emails get the Claude subscription first
    res.json(wait ? { issue: null, wait } : { issue: db.outsideUser(() => nextIssue()) ?? null });
  });
  app.post("/api/fixer/:id/report", (req, res) => res.json(db.outsideUser(() => reportIssue(id(req), req.body))));
  app.put("/api/company/mail/settings", async (req, res) => {
    owner(req);
    res.json(await saveMailSettings(req.body ?? {}));
  });
  app.delete("/api/company/mail/settings", (req, res) => {
    owner(req);
    res.json(disconnectMail());
  });
  app.post("/api/company/mail/older", (req, res) => {
    owner(req);
    res.json(sortOlder());
  });
  app.patch("/api/company/mail/:id", async (req, res) => {
    owner(req);
    if (req.body?.retry === true) retryMail(id(req));
    else editDraft(id(req), text(req.body?.draft, 10_000));
    res.json(await pendingApprovals());
  });
  app.delete("/api/company/mail/no-email/:id", (req, res) => {
    owner(req);
    unbar(id(req));
    res.json(mailView());
  });
  // ----- market data: every business the Finder read (owner, 8 Dec 2026) -----
  app.get("/api/company/market", (req, res) => {
    owner(req);
    res.json(market(filterOf(req.query)));
  });
  app.post("/api/company/market/leads", (req, res) => {
    owner(req);
    const f = filterOf(req.body?.filter);
    const offer = typeof req.body?.offer === "string" ? req.body.offer.trim().slice(0, 200) : "";
    const known = new Set(allLeads().map((l) => l.email.toLowerCase()).filter(Boolean));
    let added = 0;
    for (const b of forLeads(f, 500)) {
      if (known.has(String(b.email).toLowerCase())) continue;
      const l: Lead = { id: nanoid(12), state: "new", at: new Date().toISOString(), score: 0, country: b.country, region: b.region ?? undefined, trade: b.trade, name: b.name, city: b.city ?? "", website: b.website, email: b.email, phone: b.phone ?? "", company: "", found: "", offer: offer || "Chosen when the email is written, from what their website shows", jobs: "" };
      putLead(l);
      linkLead(b.key, l.id);
      known.add(String(b.email).toLowerCase());
      added++;
    }
    if (added) s.say(undefined, "Outreach", `${added.toLocaleString("en-GB")} ${added === 1 ? "business" : "businesses"} from Market data added as leads${offer ? ` for "${offer}"` : ""}`, "info", "/company/outreach");
    res.json({ added });
  });
  app.post("/api/company/market/clear", (req, res) => {
    owner(req);
    const f = filterOf(req.body?.filter);
    const n = clearMarket(f, Number(req.body?.confirm));
    const label = (k?: string) => SIGNALS.find(([x]) => x === k)?.[1] ?? k;
    const said = [f.country, f.trade, f.platform && (f.platform === "none" ? "no known platform" : `on ${f.platform}`), f.has && `with ${label(f.has)}`, f.no && `without ${label(f.no)}`, f.olderThan && `last read over ${f.olderThan} days ago`].filter(Boolean).join(", ");
    s.say(undefined, "You", `Deleted ${n.toLocaleString("en-GB")} ${n === 1 ? "business" : "businesses"} from Market data${said ? ` (${said})` : " (all of them)"}`, "info");
    res.json({ deleted: n });
  });
  // ----- outreach: approving an email goes through the approvals above -----
  app.get("/api/company/outreach", (req, res) => res.json(leads(req.query)));
  app.get("/api/company/outreach/queue", (_req, res) => res.json(queue()));
  app.get("/api/company/outreach/:id", (req, res) => res.json(lead(id(req))));
  // job posts: remote B2B openings in Poland, where a cold business email needs consent first (owner, 14 Dec 2026)
  // LinkedIn people: agency founders to connect with by hand, with a first message to paste (owner, 14 Dec 2026)
  app.get("/api/company/linkedin-people", (_req, res) => res.json({ settings: peopleSettings(), people: people(), stats: peopleStats(), countries: PEOPLE_COUNTRIES }));
  app.put("/api/company/linkedin-people/settings", (req, res) => {
    owner(req);
    res.json(savePeopleSettings(req.body ?? {}));
  });
  app.post("/api/company/linkedin-people/find", async (req, res) => {
    owner(req);
    res.json({ found: await findPeople(true) });
  });
  app.post("/api/company/linkedin-people/:id/state", (req, res) => {
    owner(req);
    res.json(markPerson(id(req), req.body?.state));
  });
  app.get("/api/company/jobs", (_req, res) => res.json({ settings: jobSettings(), posts: jobPosts() }));
  app.put("/api/company/jobs/settings", (req, res) => {
    owner(req);
    res.json(saveJobSettings(req.body ?? {}));
  });
  app.post("/api/company/jobs/find", async (req, res) => {
    owner(req);
    res.json({ found: await findJobPosts(true) });
  });
  app.post("/api/company/jobs/:id/state", (req, res) => {
    owner(req);
    res.json(markJob(id(req), req.body?.state));
  });
  app.post("/api/company/jobs/:id/note", async (req, res) => {
    owner(req);
    res.json(await draftNote(id(req)));
  });
  app.put("/api/company/outreach/settings", (req, res) => {
    owner(req);
    res.json(saveOutreach(req.body ?? {}));
  });
  app.post("/api/company/outreach/import", (req, res) => {
    owner(req);
    res.json(importLeads(text(req.body?.csv, 8_000_000)));
  });
  app.post("/api/company/outreach/draft", (req, res) => {
    owner(req);
    res.json({ drafting: wantDrafts(req.body?.ids) });
    db.outsideUser(() => outreachTick()).catch((e) => console.warn("[outreach]", e?.message ?? e));
  });
  // "Try again now" on the Writer: ends its wait after a Claude error or limit, e.g. once a new token is added (owner, 10 Dec 2026)
  app.post("/api/company/outreach/retry", (req, res) => {
    owner(req);
    res.json(retryWriting());
    db.outsideUser(() => autoNext()).catch((e) => console.warn("[outreach]", e?.message ?? e));
  });
  app.post("/api/company/outreach/redo", (req, res) => {
    owner(req);
    res.json({ count: redoDrafts() });
  });
  // the owner's note to the writer: the email is written again from their website and checked, then waits for the owner (owner, 8 Dec 2026)
  app.post("/api/company/outreach/:id/rewrite", (req, res) => {
    owner(req);
    const u = db.currentUser();
    res.json(startRewrite(id(req), req.body?.note, (u && getUser(u.id)?.name) || "You"));
  });
  app.patch("/api/company/outreach/:id", (req, res) => {
    owner(req);
    res.json(changeLead(id(req), req.body ?? {}));
  });
  app.get("/api/company/clones", (_req, res) => res.json(cloneHistory()));
  // every background timer in this server: last run, last error (owner only, like everything under /api/company)
  app.get("/api/company/jobs", (_req, res) => {
    res.json({ jobs: listJobs(), renderPc: workerMode() });
  });
  app.post("/api/company/clones/sync", async (req, res) => {
    dashboardOnly(req);
    res.json(await syncClones());
  });
}

export function startCompanyWorkers() {
  if (workerMode()) return;
  onFailure((subject, t) => void alertOwner(subject, t));
  onAlert((subject, t) => void alertOwner(subject, t));
  startJob({ name: "company-report", label: "Reports: daily progress email to the owner", everyMs: 60_000, skipsOnRenderPc: true, logTag: "daily email" }, reportTick);
  startCompany();
  recoverMail();
  recoverOutreach();
  recoverEbooks();
  // the company's minute jobs: same timing as before (first run after 20 s, then every minute), each listed on its own
  const minute = (name: string, label: string, fn: () => unknown) => startJob({ name, label, everyMs: 60_000, firstMs: 20_000, skipsOnRenderPc: true, logTag: "company" }, fn);
  minute("approval-emails", "Approvals: email the owner new items", approvalEmailTick);
  minute("github-clones", "GitHub: count clones", clonesTick);
  minute("ideas-live", "Ideas: check what went live", liveTick);
  minute("mailbox", "Mailbox: read and send", () => db.outsideUser(() => mailTick()));
  minute("outreach-drafts", "Outreach: write emails", () => db.outsideUser(() => outreachTick()));
  minute("outreach-auto", "Outreach: find and book leads", () => db.outsideUser(() => autoTick()));
  minute("uk-register", "Outreach: check the UK company register", () => db.outsideUser(() => ukTick()));
  minute("mx", "Outreach: check mail servers", () => db.outsideUser(() => mxTick()));
  minute("deliverability", "Outreach: watch bounces and spam notices", () => db.outsideUser(() => deliverabilityTick()));
  minute("ebook-orders", "E-books: handle orders", () => db.outsideUser(async () => orderTick()));
  startJob({ name: "linkedin-people", label: "Outreach: find agency founders on LinkedIn once a day", everyMs: 30 * 60_000, firstMs: 90_000, skipsOnRenderPc: true, logTag: "company" }, () => db.outsideUser(async () => peopleTick()));
  startJob({ name: "job-posts", label: "Outreach: read new job posts in Poland once a day", everyMs: 30 * 60_000, firstMs: 60_000, skipsOnRenderPc: true, logTag: "company" }, () => db.outsideUser(async () => jobTick()));
  minute("health", "Health: report problems to the fixer", () => db.outsideUser(async () => healthTick()));
  // sending never waits for writing; every 5 seconds, so a 25 to 35 second gap is kept, not rounded up to a minute
  startJob({ name: "outreach-send", label: "Outreach: send booked emails", everyMs: 5_000, skipsOnRenderPc: true, logTag: "company" }, () => db.outsideUser(() => autoSend()));
}
