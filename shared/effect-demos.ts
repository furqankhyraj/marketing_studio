/**
 * Effect demos: a reel that teaches a video effect plays that effect on screen instead of only naming it
 * (Furqan, 21 Dec 2026: "jo hum doosro ko sikha rahay hai yeh hum isi effect k sath banani chahyeh thi, jo hum keh
 * rahay hai woh khud video may ho to user ziada engage rehta hai"). The renderer draws each one on the scene's own
 * picture or clip (renderer/src/remotion/components/EffectDemo.tsx); the planner adds them, the picture gate holds a
 * reel whose scene names an effect but doesn't show it.
 */
import type { SceneDemo, SceneSfxKind } from "./types.ts";

export type EffectId = SceneDemo["effect"];

export interface EffectInfo {
  id: EffectId;
  name: string;                 // the chip on screen
  names: RegExp;                // how a headline names it
  what: string;                 // for the writer: what the viewer sees
  two: boolean;                 // shows a second picture (scene.demo.media2)
  at: number;                   // share of the scene where the effect hits (its sound lands there)
  sfx?: SceneSfxKind;
}

export const EFFECTS: EffectInfo[] = [
  { id: "speed-ramp", name: "Speed ramp", names: /speed[\s-]*ramp|ramp(ing)? speed/i, what: "the shot runs at normal speed, drops into slow motion, then bursts fast; a speed readout shows 1x → 0.2x → 3x", two: false, at: 0.7, sfx: "whoosh" },
  { id: "whip-pan", name: "Whip pan", names: /whip[\s-]*(pan|transition)|swish pan/i, what: "the camera whips sideways in a motion blur and lands on the next shot", two: true, at: 0.47, sfx: "whoosh" },
  { id: "match-cut", name: "Match cut", names: /match[\s-]*cut/i, what: "a hard cut from one shot to another where the same shape sits in the same place (a ring marks it)", two: true, at: 0.5, sfx: "click" },
  { id: "dolly-zoom", name: "Dolly zoom", names: /dolly[\s-]*zoom|vertigo (effect|shot|zoom)|zolly/i, what: "the centre stays the same size while the background stretches away around it", two: false, at: 0.9, sfx: "riser" },
  { id: "rack-focus", name: "Rack focus", names: /rack[\s-]*focus|focus[\s-]*pull|pull focus/i, what: "focus moves from a sharp picture in front (background blurred) to the background (front goes soft)", two: true, at: 0.45 },
  { id: "freeze-frame", name: "Freeze frame", names: /freeze[\s-]*frame/i, what: "the shot moves, then stops dead on one frame with a flash", two: false, at: 0.55, sfx: "shutter" },
  { id: "crash-zoom", name: "Crash zoom", names: /crash[\s-]*zoom|snap[\s-]*zoom|punch[\s-]*(in|zoom)|zoom[\s-]*punch/i, what: "a sudden fast zoom into the subject", two: false, at: 0.45, sfx: "impact" },
];

export const EFFECT_IDS = new Set<string>(EFFECTS.map((e) => e.id));
export const effectInfo = (id: string | undefined): EffectInfo | undefined => EFFECTS.find((e) => e.id === id);

/** The effect a scene's headline (or subtext) names, if any: the first one named. */
export function effectNamed(text: string | undefined): EffectInfo | undefined {
  if (!text) return undefined;
  let best: { e: EffectInfo; i: number } | undefined;
  for (const e of EFFECTS) {
    const m = e.names.exec(text);
    if (m && (!best || m.index < best.i)) best = { e, i: m.index };
  }
  return best?.e;
}

/** Writer note: the effects Studio can play, and the rule. */
export const EFFECT_DEMO_RULE = `Teach by showing: when a reel teaches a video effect, transition or edit, the scene that names it must PLAY it, not only name it. Give that scene "demo": {"effect": one of ${EFFECTS.map((e) => `"${e.id}"`).join(", ")}} (${EFFECTS.map((e) => `${e.id} = ${e.what}`).join("; ")}). whip-pan, match-cut and rack-focus show two shots: add "mediaQuery2" (2-4 words) for the second one. One effect per scene, its headline is the effect's name. A scene listing several effects at once is not a demo: give each its own scene. Same for any other "how to" (a prompt, a setting, an app): the scene shows the thing happening, never only a text card about it.`;
