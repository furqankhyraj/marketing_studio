// Render tests for the pages with the newest sections: each page is mounted against the dashboard's built-in mock API,
// renders its loading state first and then its loaded state, and must not hit React's hook-order error (#310,
// "Rendered more hooks than during the previous render"), which blanked Brand Brain in production.
// Run: cd web && npm test
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";

let Providers: (p: { children: ReactNode }) => ReactNode;
let pages: Record<string, () => ReactNode>;
let errors: string[] = [];

beforeAll(async () => {
  localStorage.setItem("sms-mock", "1"); // the api module reads this when it loads: use the in-memory mock API
  const [{ ToastProvider }, { BrandProvider }] = await Promise.all([import("../src/state/toast"), import("../src/state/brand")]);
  const [Brain, Settings, Autopilot, Automations, Instagram, BrandSettings] = (
    await Promise.all([import("../src/pages/BrandBrain"), import("../src/pages/SettingsPage"), import("../src/pages/Autopilot"), import("../src/pages/Automations"), import("../src/pages/InstagramPage"), import("../src/pages/BrandSettings")])
  ).map((m) => m.default);
  Providers = ({ children }) => (
    <ToastProvider>
      <BrandProvider>{children}</BrandProvider>
    </ToastProvider>
  );
  pages = { "/brain": () => <Brain />, "/settings": () => <Settings />, "/autopilot": () => <Autopilot />, "/automations": () => <Automations />, "/instagram": () => <Instagram />, "/brand-settings": () => <BrandSettings /> };
});

function mount(path: string, brandId = "b1") {
  localStorage.setItem("sms-brand", brandId);
  errors = [];
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void errors.push(a.map(String).join(" ")));
  const Page = pages[path];
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Providers>
        <Routes>
          <Route path={path} element={<Page />} />
        </Routes>
      </Providers>
    </MemoryRouter>,
  );
}
const hookErrors = () => errors.filter((e) => /Rendered (more|fewer) hooks|#310|#300|change in the order of Hooks/i.test(e));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("pages render their loading and loaded states without hook-order errors", () => {
  test("Brand Brain: loading skeleton, then the brand with 'Post as-is' on library images", async () => {
    const { container } = mount("/brain");
    expect(container.textContent ?? "").not.toMatch(/Post as-is/); // still loading
    expect(await screen.findByText(/Post as-is/, {}, { timeout: 4000 })).toBeTruthy();
    expect(hookErrors()).toEqual([]);
  });

  test("Settings: the Unified login block and the real redirect URL", async () => {
    mount("/settings");
    expect(await screen.findByText(/API setup with Unified login/, {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByText("http://localhost:4300/api/instagram/callback")).toBeTruthy();
    expect(hookErrors()).toEqual([]);
  });

  test("Autopilot: points to Brand settings for the daily email and jobs", async () => {
    mount("/autopilot");
    expect(await screen.findByText("Brand settings", {}, { timeout: 4000 })).toBeTruthy();
    expect(hookErrors()).toEqual([]);
  });

  test("Brand settings: the daily feed / weekday series card, trend report and daily email", async () => {
    mount("/brand-settings");
    expect(await screen.findByText("Daily feed", {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByText("Weekday series")).toBeTruthy();
    expect(await screen.findByText("Weekly trend report", {}, { timeout: 4000 })).toBeTruthy();
    expect(await screen.findByText(/Daily growth & plan email/, {}, { timeout: 4000 })).toBeTruthy();
    expect(hookErrors()).toEqual([]);
  });

  test("Automations: thank-you replies, needs a reply, quiz post", async () => {
    mount("/automations");
    expect(await screen.findByText("Thank-you replies", {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByText(/Needs a reply/)).toBeTruthy();
    expect(screen.getByText("Quiz post")).toBeTruthy();
    expect(hookErrors()).toEqual([]);
  });

  test("Instagram (connected): the Facebook Page option", async () => {
    mount("/instagram", "b1");
    expect(await screen.findByText("Also post to the Facebook Page", {}, { timeout: 4000 })).toBeTruthy();
    expect(hookErrors()).toEqual([]);
  });

  test("Instagram (not connected): the connection method choice", async () => {
    mount("/instagram", "b2");
    expect(await screen.findByText("Connection method", {}, { timeout: 4000 })).toBeTruthy();
    expect(hookErrors()).toEqual([]);
  });
});
