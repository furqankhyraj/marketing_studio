import { useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import {
  Activity, BookOpen, Bot, Brain, Building2, CalendarDays, Check, Clapperboard, ChevronDown, ChevronRight, ClipboardCheck, Film, FlaskConical, GitBranch, Heart, Home, LayoutGrid, Lightbulb, Mail, Megaphone, Menu,
  MessageCircle, MessageSquareReply, Moon, Palette, Pin, Plus, Radar, Rocket, Scissors, Send, Settings, SlidersHorizontal, Store, Sun, Target, Users, Wand2, X, Zap,
} from "lucide-react";
import { Instagram } from "./icons";
import { api, mockEnabled } from "../lib/api";
import { cx } from "../lib/format";
import { useBrands } from "../state/brand";
import { useTheme } from "../state/theme";
import { isOwner, useMe } from "../state/me";
import { ClaudeStatusBadge } from "./ClaudeStatusBadge";
import { useApprovalCount } from "../state/approvals";
import { AssistantLauncher } from "./chat/Assistant";
import { CommandPalette, SearchButton } from "./CommandPalette";

export type NavItem = { to: string; label: string; icon: ReactNode; end?: boolean; badge?: boolean };
export type NavGroup = { group?: string; ownerOnly?: boolean; items: NavItem[] };
/** The menu. Groups marked ownerOnly (DouzeTech's own sales and company work) are shown to the Studio owner only. */
export const NAV: NavGroup[] = [
  {
    items: [
      { to: "/", label: "Home", icon: <Home className="size-4" />, end: true },
      { to: "/approvals", label: "Approvals", icon: <Heart className="size-4" />, badge: true },
    ],
  },
  {
    group: "Create",
    items: [
      { to: "/plan", label: "Weekly plan", icon: <Wand2 className="size-4" /> },
      { to: "/autopilot", label: "Autopilot", icon: <Rocket className="size-4" /> },
      { to: "/clips", label: "Clips", icon: <Scissors className="size-4" /> },
      { to: "/long-videos", label: "Long videos", icon: <Film className="size-4" /> },
      { to: "/styles", label: "Styles", icon: <Palette className="size-4" /> },
      { to: "/formats", label: "Format lab", icon: <FlaskConical className="size-4" /> },
    ],
  },
  {
    group: "Content",
    items: [
      { to: "/library", label: "Library", icon: <LayoutGrid className="size-4" /> },
      { to: "/calendar", label: "Calendar", icon: <CalendarDays className="size-4" /> },
    ],
  },
  {
    group: "Brand",
    items: [
      { to: "/brain", label: "Brand Brain", icon: <Brain className="size-4" /> },
      { to: "/brand-settings", label: "Brand settings", icon: <SlidersHorizontal className="size-4" /> },
    ],
  },
  {
    group: "Channels",
    items: [
      { to: "/instagram", label: "Instagram", icon: <Instagram className="size-4" /> },
      { to: "/channels", label: "YouTube & TikTok", icon: <Clapperboard className="size-4" /> },
      { to: "/linkedin", label: "LinkedIn", icon: <Send className="size-4" /> },
      { to: "/whatsapp", label: "WhatsApp", icon: <MessageCircle className="size-4" /> },
      { to: "/pinterest", label: "Pinterest", icon: <Pin className="size-4" /> },
      { to: "/ads", label: "Meta Ads", icon: <Megaphone className="size-4" /> },
      { to: "/etsy", label: "Etsy shop", icon: <Store className="size-4" /> },
    ],
  },
  {
    group: "Engage",
    items: [
      { to: "/automations", label: "Automations", icon: <MessageSquareReply className="size-4" /> },
      { to: "/audit", label: "Audit", icon: <ClipboardCheck className="size-4" /> },
      { to: "/research", label: "Market research", icon: <Radar className="size-4" /> },
    ],
  },
  {
    group: "Sales",
    ownerOnly: true,
    items: [
      { to: "/company/outreach", label: "Outreach", icon: <Target className="size-4" /> },
      { to: "/company/email", label: "Mailbox", icon: <Mail className="size-4" /> },
      { to: "/company/ebooks", label: "E-books", icon: <BookOpen className="size-4" /> },
    ],
  },
  {
    group: "Company",
    ownerOnly: true,
    items: [
      { to: "/company", label: "Task board", icon: <Building2 className="size-4" />, end: true },
      { to: "/company/team", label: "Team", icon: <Users className="size-4" /> },
      { to: "/company/ideas", label: "Ideas", icon: <Lightbulb className="size-4" /> },
      { to: "/company/github", label: "GitHub", icon: <GitBranch className="size-4" /> },
      { to: "/company/renders", label: "Renders", icon: <Clapperboard className="size-4" /> },
      { to: "/company/health", label: "Health", icon: <Activity className="size-4" /> },
    ],
  },
  {
    group: "Settings",
    items: [
      { to: "/settings", label: "Settings", icon: <Settings className="size-4" /> },
      { to: "/claude", label: "Connect to Claude", icon: <Bot className="size-4" /> },
    ],
  },
];
export const navFor = (owner: boolean) => NAV.filter((g) => owner || !g.ownerOnly);
/** The menu entry a path belongs to: an exact match first, then the longest link the path starts with. */
export function findNav(pathname: string, owner = true): { group?: string; item: NavItem } | undefined {
  const path = pathname.replace(/\/+$/, "") || "/";
  let best: { group?: string; item: NavItem } | undefined;
  for (const g of navFor(owner))
    for (const item of g.items) {
      if (item.to === path) return { group: g.group, item };
      const prefix = item.to !== "/" && !item.end && path.startsWith(item.to + "/");
      if (prefix && (!best || item.to.length > best.item.to.length)) best = { group: g.group, item };
    }
  return best;
}
const COLLAPSED_KEY = "studio.nav.collapsed";
function useCollapsed() {
  const [collapsed, setCollapsed] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
    } catch {
      return [];
    }
  });
  const toggle = (g: string) =>
    setCollapsed((c) => {
      const next = c.includes(g) ? c.filter((x) => x !== g) : [...c, g];
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next));
      return next;
    });
  return { collapsed, toggle };
}
const mobileTabs = (owner: boolean): NavItem[] => [
  { to: "/", label: "Home", icon: <Home className="size-5" />, end: true },
  { to: "/approvals", label: "Approvals", icon: <Heart className="size-5" />, badge: true },
  { to: "/calendar", label: "Calendar", icon: <CalendarDays className="size-5" /> },
  owner ? { to: "/company/outreach", label: "Outreach", icon: <Target className="size-5" /> } : { to: "/library", label: "Library", icon: <LayoutGrid className="size-5" /> },
];

export function Logo({ compact }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="brand-gradient flex size-8 items-center justify-center rounded-xl text-white shadow-md shadow-fuchsia-500/25">
        <Zap className="size-4.5" fill="currentColor" />
      </div>
      {!compact && (
        <div className="leading-tight">
          <div className="text-sm font-bold tracking-tight">Studio</div>
        </div>
      )}
    </div>
  );
}

function SideNav({ onNavigate }: { onNavigate?: () => void }) {
  const owner = isOwner(useMe());
  const waiting = useApprovalCount();
  const { collapsed, toggle } = useCollapsed();
  const here = findNav(useLocation().pathname, owner)?.group;
  /** A group stays open while you're on one of its pages. */
  const shut = (g: NavGroup) => !!g.group && g.group !== here && collapsed.includes(g.group);
  return (
    <nav className="flex flex-col gap-4" aria-label="Main">
      {navFor(owner).map((g, gi) => (
        <div key={g.group ?? gi}>
          {g.group && (
            <button
              type="button"
              onClick={() => toggle(g.group!)}
              aria-expanded={!shut(g)}
              className="mb-1 flex w-full items-center justify-between rounded-lg px-3 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 hover:text-zinc-600 dark:text-zinc-500 dark:hover:text-zinc-300"
            >
              {g.group}
              <ChevronDown className={cx("size-3.5 transition", shut(g) && "-rotate-90")} />
            </button>
          )}
          {!shut(g) && <div className="flex flex-col gap-0.5">
            {g.items.map((it) => (
              <NavLink
                key={it.to}
                to={it.to}
                end={it.end}
                onClick={onNavigate}
                className={({ isActive }) =>
                  cx(
                    "flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition",
                    isActive
                      ? "bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-200"
                      : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/60 dark:hover:text-zinc-100",
                  )
                }
              >
                {it.icon}
                <span className="flex-1">{it.label}</span>
                {it.badge && waiting > 0 && <span className="rounded-full bg-amber-100 px-1.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">{waiting}</span>}
              </NavLink>
            ))}
          </div>}
        </div>
      ))}
    </nav>
  );
}

function BrandAvatar({ name, className }: { name: string; className?: string }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");
  return <div className={cx("brand-gradient flex shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white", className ?? "size-7")}>{initials || "?"}</div>;
}

function BrandSwitcher() {
  const { brands, brand, setBrandId } = useBrands();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  return (
    <div className="relative min-w-0" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex h-10 max-w-[15rem] items-center gap-2 rounded-xl border border-zinc-200 bg-white pl-1.5 pr-2.5 text-sm font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:bg-zinc-800 sm:max-w-xs"
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        {brand ? <BrandAvatar name={brand.name} /> : <div className="size-7 rounded-lg bg-zinc-200 dark:bg-zinc-700" />}
        <span className="truncate">{brand?.name ?? "No brand yet"}</span>
        <ChevronDown className="size-4 shrink-0 text-zinc-400" />
      </button>
      {open && (
        <div className="toast-in absolute left-0 z-40 mt-2 w-72 overflow-hidden rounded-2xl border border-zinc-200 bg-white p-1.5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900" role="listbox">
          <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Brands</div>
          {brands.length === 0 && <div className="px-2.5 py-2 text-sm text-zinc-500">No brands yet</div>}
          {brands.map((b) => (
            <button
              key={b.id}
              role="option"
              aria-selected={b.id === brand?.id}
              onClick={() => {
                setBrandId(b.id);
                setOpen(false);
              }}
              className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <BrandAvatar name={b.name} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{b.name}</div>
                <div className="truncate text-xs text-zinc-500">{b.instagramHandle ? `@${b.instagramHandle.replace(/^@/, "")}` : b.website ?? "—"}</div>
              </div>
              {b.id === brand?.id && <Check className="size-4 text-violet-600" />}
            </button>
          ))}
          <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
          <button
            onClick={() => {
              setOpen(false);
              nav("/new");
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm font-medium text-violet-700 hover:bg-violet-50 dark:text-violet-300 dark:hover:bg-violet-950/50"
          >
            <Plus className="size-4" /> Add a brand
          </button>
        </div>
      )}
    </div>
  );
}

const PKT = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
/** "15 Dec, 10:12 am PKT" (Pakistan time, GMT+5) */
export const pkt = (iso?: string) => (iso && !Number.isNaN(Date.parse(iso)) ? `${PKT.format(new Date(iso))} PKT` : undefined);
const REPO_URL = "https://github.com/furqankhyraj/marketing_studio/commit/";

/** Sidebar footer: the commit this Studio server actually runs (baked into the image at build time), when it was
 *  deployed, and the commit each render PC runs, so a silent rollback or a stale worker shows at a glance. */
export function VersionInfo() {
  const [h, setH] = useState<Awaited<ReturnType<typeof api.health>>>();
  useEffect(() => {
    let alive = true;
    const load = () => api.health().then((r) => alive && setH(r), () => undefined);
    load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  const b = h?.build;
  if (!b) return null;
  const live = b.commit?.slice(0, 7);
  // the time this server started on this build = when the deploy went live (the image build can finish 20+ min earlier)
  const deployed = pkt(b.startedAt ?? b.builtAt);
  return (
    <div className="space-y-1 border-t border-zinc-200 px-2 pt-3 text-[11px] leading-snug text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
      <div title={b.commit ? `Live commit ${b.commit}${b.builtAt ? `, image built ${pkt(b.builtAt)}` : ""}` : undefined}>
        <span className="font-medium text-zinc-600 dark:text-zinc-300">Live</span>{" "}
        {live ? (
          <a href={REPO_URL + b.commit} target="_blank" rel="noreferrer" className="font-mono hover:underline">
            {live}
          </a>
        ) : (
          <span>unknown commit</span>
        )}
        {deployed && <> · deployed {deployed}</>}
      </div>
      {h.workers?.map((w) => {
        const c = w.commit?.slice(0, 7);
        const behind = !!(c && live && c !== live);
        return (
          <NavLink key={w.name} to="/company/renders" title={`${w.name}, last seen ${pkt(w.lastSeenAt)}. Open Renders: queue, progress and logs`} className={cx("block truncate hover:underline", behind && "text-amber-600 dark:text-amber-400")}>
            <span className="font-medium">Render PC</span> <span className="font-mono">{c ?? "?"}</span>
            {behind ? " · not on live commit" : c ? " · in sync" : ""}
          </NavLink>
        );
      })}
      {h.workers?.length === 0 && <NavLink to="/company/renders" className="block text-amber-600 hover:underline dark:text-amber-400">Render PC not connected (15 min)</NavLink>}
    </div>
  );
}

function ServerBanner() {
  const { error, refresh } = useBrands();
  const [down, setDown] = useState(false);
  useEffect(() => {
    let alive = true;
    const check = () =>
      api.health().then(
        () => alive && setDown(false),
        () => alive && setDown(true),
      );
    check();
    const t = setInterval(check, 15000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  if (!down && !error) return null;
  return (
    <div className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold">API server is not reachable.</span>
        <span>
          Start the server: <code className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-xs dark:bg-amber-900/60">npm run dev</code> in{" "}
          <code className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-xs dark:bg-amber-900/60">server/</code> (or <code className="font-mono text-xs">npm run dev</code> in the project root).
        </span>
        <button onClick={() => refresh()} className="font-medium underline underline-offset-2">
          Retry
        </button>
      </div>
    </div>
  );
}

export function Layout() {
  const [drawer, setDrawer] = useState(false);
  const { theme, toggle } = useTheme();
  const loc = useLocation();
  const mock = mockEnabled();
  const owner = isOwner(useMe());
  const [palette, setPalette] = useState(false);
  useEffect(() => setDrawer(false), [loc.pathname]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  return (
    <div className="min-h-dvh">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-zinc-200 bg-white/80 px-3 py-5 backdrop-blur lg:flex dark:border-zinc-800 dark:bg-zinc-900/60">
        <div className="px-2">
          <Logo />
        </div>
        <div className="mt-7 flex-1 overflow-y-auto">
          <SideNav />
        </div>
        <VersionInfo />
      </aside>

      {/* Mobile drawer */}
      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-zinc-950/50" onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col overflow-y-auto bg-white px-3 py-5 pt-[calc(1.25rem+env(safe-area-inset-top))] dark:bg-zinc-900">
            <div className="mb-6 flex items-center justify-between px-2">
              <Logo />
              <button onClick={() => setDrawer(false)} className="rounded-lg p-1 text-zinc-500" aria-label="Close menu">
                <X className="size-5" />
              </button>
            </div>
            <SideNav onNavigate={() => setDrawer(false)} />
            <div className="mt-auto pt-4">
              <VersionInfo />
            </div>
          </div>
        </div>
      )}

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 pt-[env(safe-area-inset-top)] border-b border-zinc-200 bg-zinc-50/85 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/80">
          <div className="mx-auto flex h-16 max-w-7xl items-center gap-2 px-4 sm:gap-3 sm:px-6">
            <button onClick={() => setDrawer(true)} className="-ml-1 rounded-lg p-2 text-zinc-600 lg:hidden dark:text-zinc-300" aria-label="Open menu">
              <Menu className="size-5" />
            </button>
            <div className="lg:hidden">
              <Logo compact />
            </div>
            <BrandSwitcher />
            <div className="flex-1" />
            <SearchButton onClick={() => setPalette(true)} />
            <ClaudeStatusBadge />
            {mock && <span className="hidden rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 sm:inline dark:bg-amber-900/60 dark:text-amber-200">Mock data</span>}
            <NavLink to="/new" className="hidden sm:block">
              <span className="brand-gradient inline-flex h-10 items-center gap-2 rounded-xl px-4 text-sm font-medium text-white shadow-sm hover:brightness-110">
                <Plus className="size-4" /> New brand
              </span>
            </NavLink>
            <button
              onClick={toggle}
              className="flex size-10 items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
              aria-label="Toggle dark mode"
            >
              {theme === "dark" ? <Sun className="size-4.5" /> : <Moon className="size-4.5" />}
            </button>
          </div>
        </header>
        <ServerBanner />
        <main className="mx-auto max-w-7xl px-4 pb-28 pt-6 sm:px-6 lg:pb-12 lg:pt-8">
          <Breadcrumb />
          <Outlet />
        </main>
      </div>

      <AssistantLauncher />
      {palette && <CommandPalette owner={owner} onClose={() => setPalette(false)} />}

      {/* Mobile bottom tabs */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden dark:border-zinc-800 dark:bg-zinc-900/95">
        <div className="grid grid-cols-5">
          {mobileTabs(owner).map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              end={t.end}
              className={({ isActive }) => cx("flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium", isActive ? "text-violet-600 dark:text-violet-300" : "text-zinc-500")}
            >
              {t.icon}
              {t.label}
            </NavLink>
          ))}
          <button onClick={() => setDrawer(true)} className="flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium text-zinc-500">
            <Menu className="size-5" />
            More
          </button>
        </div>
      </nav>
    </div>
  );
}

/** "Group / Page" above every page, from the same menu entries, so a page always says where it sits. */
function Breadcrumb() {
  const owner = isOwner(useMe());
  const hit = findNav(useLocation().pathname, owner);
  if (!hit?.group) return null;
  return (
    <nav aria-label="Breadcrumb" className="mb-2 flex items-center gap-1.5 text-xs font-medium text-zinc-500">
      <span className="uppercase tracking-wide">{hit.group}</span>
      <ChevronRight className="size-3.5 text-zinc-400" />
      <span className="text-zinc-700 dark:text-zinc-300">{hit.item.label}</span>
    </nav>
  );
}

export { BrandAvatar };
