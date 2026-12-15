// TikTok review rules on a reel's screen (TikTok content sharing guidelines).
import { describe, expect, it } from "vitest";
import { formProblem, labelFor, type TikTokForm } from "../src/components/TikTokPostBox";

const f: TikTokForm = { privacyLevel: "PUBLIC_TO_EVERYONE", allowComments: false, allowDuet: false, allowStitch: false, commercial: false, yourBrand: false, brandedContent: false };

describe("TikTok review box", () => {
  it("needs a privacy choice, a disclosure option when disclosing, and no private branded content", () => {
    expect(formProblem(f)).toBeUndefined();
    expect(formProblem({ ...f, privacyLevel: "" })).toMatch(/Choose who can see/);
    expect(formProblem({ ...f, commercial: true })).toMatch(/Your brand, Branded content/);
    expect(formProblem({ ...f, commercial: true, brandedContent: true, privacyLevel: "SELF_ONLY" })).toMatch(/can't be private/);
  });
  it("shows TikTok's label: Paid partnership wins over Promotional content", () => {
    expect(labelFor({ commercial: false, yourBrand: true, brandedContent: false })).toBeUndefined();
    expect(labelFor({ commercial: true, yourBrand: true, brandedContent: false })).toBe("Promotional content");
    expect(labelFor({ commercial: true, yourBrand: true, brandedContent: true })).toBe("Paid partnership");
  });
});
