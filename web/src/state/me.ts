// Who is signed in, fetched once per page load and shared by every component that asks.
// A local Studio (no accounts) answers { hosted: false }: the person at the keyboard runs it, so they count as the owner.
import { useEffect, useState } from "react";
import { request } from "../lib/api";

export type Me = { hosted: boolean; user?: { id: string; login: string; name: string; role: "owner" | "member" } };

let cached: Promise<Me> | undefined;
export function loadMe(): Promise<Me> {
  cached ??= request<Me>("GET", "/api/me").catch(() => ({ hosted: false }) as Me);
  return cached;
}

/** True when the person may see owner-only areas: the owner of a hosted Studio, or anyone on a local one. */
export const isOwner = (me: Me | undefined) => !!me && (!me.hosted || !me.user || me.user.role === "owner");

export function useMe(): Me | undefined {
  const [me, setMe] = useState<Me>();
  useEffect(() => {
    let alive = true;
    loadMe().then((m) => alive && setMe(m));
    return () => {
      alive = false;
    };
  }, []);
  return me;
}
