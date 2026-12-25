// A deleted post's rendered files go with it, except the ones another post still uses: a copy of a reel keeps speaking
// with the first reel's voice file, and would lose its voice at the next render.
import fs from "node:fs";
import path from "node:path";

/** Remove renders/<id>, keeping files that one of `others` (the remaining posts) refers to. Returns the kept paths. */
export function removeRenders(rendersDir: string, id: string, others: unknown[]): string[] {
  const dir = path.join(rendersDir, id);
  if (!id || !fs.existsSync(dir)) return [];
  const mark = `/renders/${id}/`;
  const used = new Set<string>();
  for (const o of others) {
    const text = JSON.stringify(o) ?? "";
    for (let i = text.indexOf(mark); i >= 0; i = text.indexOf(mark, i + 1)) {
      const rest = text.slice(i + mark.length).match(/^[^"?#\\\s]+/)?.[0];
      if (rest) used.add(path.normalize(decodeURIComponent(rest)));
    }
  }
  if (!used.size) {
    fs.rmSync(dir, { recursive: true, force: true });
    return [];
  }
  const kept: string[] = [];
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (e.isDirectory()) continue;
    const file = path.join(e.parentPath, e.name);
    if (used.has(path.relative(dir, file))) kept.push(path.relative(dir, file));
    else fs.rmSync(file, { force: true });
  }
  return kept;
}
