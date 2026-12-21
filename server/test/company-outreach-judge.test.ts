// The first email's check: a line about their own services, or a plain question, is not our offer (20 Dec 2026).
import assert from "node:assert/strict";
import { test } from "node:test";
import { judge, offersUs } from "../src/company/outreach-write.ts";

test("only a sentence that speaks as us, or suggests something, can offer our service", () => {
  assert.equal(offersUs("You run Meta Ads for clients, with creative testing on Facebook and Instagram."), false);
  assert.equal(offersUs("When your clients run ads, who usually makes their new video ads?"), false);
  assert.equal(offersUs("Your US clients mostly buy online."), false);
  assert.equal(offersUs("Pour ces marques, les vidéos publicitaires viennent plutôt d'un tournage ou d'un monteur ?"), false);
  assert.equal(offersUs("We can make video ads for your clients."), true);
  assert.equal(offersUs("Want me to send over two ideas?"), true);
  assert.equal(offersUs("Have you thought about AI video ads?"), true);
  assert.equal(offersUs("Nous pouvons créer vos vidéos."), true);
});

test("a true line about their services and a plain question pass, a pitch still fails", () => {
  const site = "Sample Media. You run Meta Ads for clients, with creative testing on Facebook and Instagram.";
  const p = { fact: "You run Meta Ads for clients, with creative testing on Facebook and Instagram.", ask: "When your clients run ads, who usually makes their new video ads?", subject: "", style: "ask" } as any;
  const yes = { aboutThem: "yes", quote: "You run Meta Ads for clients, with creative testing on Facebook and Instagram.", offer: "yes", offered: "no", haveIt: "no" } as const;
  const q = { n: 2, aboutThem: "no", quote: "", offer: "yes", offered: "no", haveIt: "no" } as const;
  assert.equal(judge(p, [{ n: 1, ...yes }, q], site, "Sample Media").why, undefined);
  const pitch = { ...p, ask: "Would you like us to make those video ads?" };
  assert.match(judge(pitch, [{ n: 1, ...yes }, q], site, "Sample Media").why ?? "", /pitches a service/);
});

test("a partner offer needs the website to show agency work, not only the map's label", async () => {
  const { agencyProof } = await import("../src/company/outreach-auto.ts");
  assert.equal(agencyProof("Laptop screen repairs. Send us your model and we send a written, fixed price, usually within 1-2 hours. Free courier pick-up Australia-wide."), false);
  assert.equal(agencyProof("We are a creative agency. Our clients trust us with branding, paid social and video production. See our case studies."), true);
});
