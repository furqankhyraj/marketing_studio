import { useSearchParams } from "react-router";

/**
 * List state kept in the URL (filters, search, sort, page), so a filtered view survives a reload and can be bookmarked or shared.
 * Changing any filter goes back to page 1. The page size is remembered per list in this browser.
 */
export function useListParams(list: string, defaultSize = 24) {
  const [params, setParams] = useSearchParams();
  const sizeKey = `studio.pageSize.${list}`;
  const stored = Number(typeof localStorage !== "undefined" ? localStorage.getItem(sizeKey) : 0);
  const page = Math.max(1, Number(params.get("page")) || 1);
  const pageSize = Number(params.get("pageSize")) || stored || defaultSize;
  const update = (changes: Record<string, string | number | undefined>, keepPage = false) =>
    setParams((p) => {
      for (const [k, v] of Object.entries(changes)) {
        if (v === undefined || v === "" || v === "all") p.delete(k);
        else p.set(k, String(v));
      }
      if (!keepPage) p.delete("page");
      return p;
    }, { replace: true });
  return {
    params,
    get: (k: string, d = "") => params.get(k) ?? d,
    set: (k: string, v: string | undefined) => update({ [k]: v }),
    page,
    pageSize,
    setPage: (p: number) => {
      update({ page: p > 1 ? p : undefined }, true);
      if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
    },
    setPageSize: (n: number) => {
      localStorage.setItem(sizeKey, String(n));
      update({ pageSize: undefined });
    },
  };
}
