// How many things wait for a yes: shown on the Approvals menu item. Polled, and refreshed at once after a decision.
import { useEffect, useState } from "react";
import { request } from "../lib/api";

const EVENT = "sms-approvals-changed";
export const notifyApprovalsChanged = () => window.dispatchEvent(new Event(EVENT));

export function useApprovalCount(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () => request<{ count: number }>("GET", "/api/approvals/count").then((r) => alive && setN(r.count), () => undefined);
    load();
    const t = setInterval(load, 30_000);
    window.addEventListener(EVENT, load);
    return () => {
      alive = false;
      clearInterval(t);
      window.removeEventListener(EVENT, load);
    };
  }, []);
  return n;
}
