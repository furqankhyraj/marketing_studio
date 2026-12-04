// What a site's robots.txt allows this reader to open (RFC 9309), how slowly it wants to be read, and its sitemaps.
export const AGENT = "socialmcpstudio";
export interface Robots { allows: (path: string) => boolean; delay: number; sitemaps: string[] } // delay in seconds

type Rule = { allow: boolean; path: string };
const matches = (rule: string, path: string) => {
  const end = rule.endsWith("$");
  const parts = (end ? rule.slice(0, -1) : rule).split("*");
  if (!path.startsWith(parts[0])) return false;
  let at = parts[0].length;
  for (const [i, p] of parts.slice(1).entries()) {
    if (end && i === parts.length - 2) return path.length - p.length >= at && path.endsWith(p);
    const next = path.indexOf(p, at);
    if (next < 0) return false;
    at = next + p.length;
  }
  return !end || at === path.length;
};

export function parseRobots(txt: string): Robots {
  const groups: { agents: string[]; rules: Rule[]; delay: number }[] = [];
  const sitemaps: string[] = [];
  let g: (typeof groups)[number] | undefined;
  let open = false; // several User-agent lines in a row share one group
  for (const line of txt.slice(0, 500_000).split(/\r\n|\r|\n/)) {
    const m = /^\s*([a-z-]+)\s*:\s*(.*?)\s*(?:#.*)?$/i.exec(line);
    if (!m) continue;
    const [key, v] = [m[1].toLowerCase(), m[2]];
    if (key === "user-agent") {
      if (!open || !g) groups.push((g = { agents: [], rules: [], delay: 0 }));
      g.agents.push(v.toLowerCase().replace(/\/.*$/, ""));
      open = true;
      continue;
    }
    if (key === "sitemap") {
      sitemaps.push(v);
      continue;
    }
    open = false;
    if (g && (key === "allow" || key === "disallow") && v) g.rules.push({ allow: key === "allow", path: v });
    if (g && key === "crawl-delay") g.delay = Number(v) || 0;
  }
  const named = groups.filter((x) => x.agents.includes(AGENT));
  const mine = named.length ? named : groups.filter((x) => x.agents.includes("*"));
  const rules = mine.flatMap((x) => x.rules).sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow)); // the longest match decides
  return { allows: (path) => rules.find((r) => matches(r.path, path))?.allow ?? true, delay: Math.max(0, ...mine.map((x) => x.delay)), sitemaps };
}
