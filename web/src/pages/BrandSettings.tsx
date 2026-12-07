// One brand's own settings: the reports and daily work Studio does for it, plus where the rest of its setup lives.
import { Link } from "react-router";
import { Brain, ChevronRight, MessageCircle, Pin, Rocket, Send, SlidersHorizontal } from "lucide-react";
import { Instagram } from "../components/icons";
import { NeedBrand } from "../components/media";
import { Card, PageHeader } from "../components/ui";
import { DailyJobsCard } from "../components/DailyJobsCard";
import { DailyEmailCard, TrendsCard } from "../components/ReportsCards";

const ELSEWHERE: [string, string, string, React.ReactNode][] = [
  ["/brain", "Brand Brain", "Voice, colours, audience, claims to avoid", <Brain className="size-4" />],
  ["/autopilot", "Autopilot", "How many posts a week, and which kinds", <Rocket className="size-4" />],
  ["/automations", "Automations", "Comment replies, DMs, offers, Shopify", <MessageCircle className="size-4" />],
  ["/instagram", "Instagram", "Account connection and posting", <Instagram className="size-4" />],
  ["/linkedin", "LinkedIn", "Daily drafts, posting days and time", <Send className="size-4" />],
  ["/pinterest", "Pinterest", "Pins, boards and how often", <Pin className="size-4" />],
];

function Inner({ brandId }: { brandId: string }) {
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <div className="space-y-6">
        <DailyEmailCard brandId={brandId} />
        <TrendsCard brandId={brandId} />
        <DailyJobsCard brandId={brandId} />
      </div>
      <Card className="h-fit p-4">
        <div className="mb-2 text-sm font-semibold">Set up on other pages</div>
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {ELSEWHERE.map(([to, label, desc, icon]) => (
            <li key={to}>
              <Link to={to} className="flex items-center gap-3 py-2.5 text-sm hover:text-violet-700 dark:hover:text-violet-300">
                <span className="text-zinc-500">{icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{label}</span>
                  <span className="block text-xs text-zinc-500">{desc}</span>
                </span>
                <ChevronRight className="size-4 text-zinc-400" />
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

export default function BrandSettingsPage() {
  return (
    <>
      <PageHeader icon={<SlidersHorizontal className="size-5" />} title="Brand settings" subtitle="The emails and daily work Studio does for this brand." />
      <NeedBrand>{(id) => <Inner key={id} brandId={id} />}</NeedBrand>
    </>
  );
}
