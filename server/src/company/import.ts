// Brings the owner's own task list (Markdown) onto the board. The text is pasted into the dashboard and stays in the
// server's database. Personal finance is left out, whatever section it sits in.
import type { ImportPreview } from "../../../shared/company.ts";
import { createTask, listTasks, say } from "./store.ts";

const PRIVATE_SECTION = /personal\s+financ/i;
const PRIVATE_LINE = /\b(salary|my (bank|tax|loan|rent|card)|personal (loan|tax|bank|finance|expense)s?|credit card bill|iban)\b/i;

export function parseTasks(text: string): ImportPreview {
  const known = new Set(listTasks().map((t) => t.ref ?? t.title));
  const out: ImportPreview["tasks"] = [];
  let section = "";
  let hidden = false;
  let level = 0;
  let finance = 0;
  let done = 0;
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const h = line.match(/^(#{1,6})\s+(.+)/);
    if (h) {
      if (hidden && h[1].length > level) continue; // a sub-heading of a private section
      section = h[2].trim();
      level = h[1].length;
      hidden = PRIVATE_SECTION.test(section);
      continue;
    }
    const m = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.+)/);
    if (!m) continue;
    if (hidden || PRIVATE_LINE.test(m[2])) finance++;
    else if (m[1] !== " ") done++;
    else {
      const ref = m[2].match(/^([A-Z]{1,4}\d+)\s*·\s*/);
      const [title, ...rest] = m[2].slice(ref?.[0].length ?? 0).split(/\s+—\s+/);
      out.push({ ref: ref?.[1], title: title.trim(), detail: rest.join("\n"), section, exists: known.has(ref?.[1] ?? title.trim()) });
    }
  }
  return { tasks: out, skipped: [{ reason: "Personal finance", count: finance }, { reason: "Already done", count: done }].filter((x) => x.count) };
}
export function importTasks(text: string, by: string): number {
  const fresh = parseTasks(text).tasks.filter((t) => !t.exists);
  for (const t of fresh) {
    const task = createTask({ title: t.title, detail: [t.section, t.detail].filter(Boolean).join("\n"), ref: t.ref, nextStep: "Decide who does this" });
    say(task.id, by, "Imported from your task list");
  }
  return fresh.length;
}
