import type { TemplateDef } from "./common.ts";
import { kineticType } from "./kinetic-type.ts";
import { productShowcase } from "./product-showcase.ts";
import { coursePromo } from "./course-promo.ts";
import { testimonialQuote } from "./testimonial-quote.ts";
import { listicleTips } from "./listicle-tips.ts";
import { beforeAfter } from "./before-after.ts";
import { seriesLaunch } from "./series-launch.ts";
import { highlighter } from "./highlighter.ts";
import { reciteWorld } from "./recite-world.ts";
import { stickStory } from "./stick-story.ts";
import { chatSkit } from "./chat-skit.ts";

export const TEMPLATES: TemplateDef[] = [kineticType, productShowcase, coursePromo, testimonialQuote, listicleTips, beforeAfter, seriesLaunch, highlighter, reciteWorld, stickStory, chatSkit];

export function getTemplate(id: string): TemplateDef | undefined {
  return TEMPLATES.find((t) => t.id === id);
}
