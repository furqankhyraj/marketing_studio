import { useEffect, useState } from "react";
import { request } from "../lib/api";
import { useToast } from "../state/toast";
import { Button, Field, Input } from "./ui";

type Storage = { retentionDays: number; cleanupAfterPublish?: boolean; rendersBytes: number; uploadsBytes: number; reclaimable: { bytes: number; posts: number; orphans: number } };

const size = (n: number) => (n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : `${(n / 1048576).toFixed(n >= 104857600 ? 0 : 1)} MB`);

/** Settings → Storage: how much space rendered media takes, how long published videos are kept, and a manual cleanup. */
export function StorageSection() {
  const { toast, fail } = useToast();
  const [s, setS] = useState<Storage | null>(null);
  const [days, setDays] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const load = () =>
    request<Storage>("GET", "/api/storage")
      .then((x) => {
        setS(x);
        setDays(String(x.retentionDays));
      })
      .catch(() => setS(null));
  useEffect(() => {
    void load();
  }, []);

  if (!s) return <p className="text-sm text-zinc-500">Storage details are not available.</p>;
  const changed = days !== String(s.retentionDays);
  const valid = /^\d{1,4}$/.test(days);

  const saveDays = async () => {
    setBusy(true);
    try {
      await request("PATCH", "/api/storage", { retentionDays: Number(days) });
      await load();
      toast("success", "Saved");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const setAfterPublish = async (on: boolean) => {
    setBusy(true);
    try {
      await request("PATCH", "/api/storage", { cleanupAfterPublish: on });
      await load();
      toast("success", on ? "Media is removed after publishing" : "Media is kept after publishing");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const clean = async () => {
    setBusy(true);
    try {
      const r = await request<{ bytes: number; posts: number }>("POST", "/api/storage/cleanup", {});
      toast("success", r.bytes ? `Freed ${size(r.bytes)}` : "Nothing to clean up");
      setConfirming(false);
      await load();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs text-zinc-500">Rendered media</dt>
          <dd className="font-medium">{size(s.rendersBytes)}</dd>
        </div>
        <div>
          <dt className="text-xs text-zinc-500">Uploaded assets</dt>
          <dd className="font-medium">{size(s.uploadsBytes)}</dd>
        </div>
        <div>
          <dt className="text-xs text-zinc-500">Can be freed now</dt>
          <dd className="font-medium">{size(s.reclaimable.bytes)}</dd>
        </div>
      </dl>
      {s.cleanupAfterPublish !== undefined && (
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-violet-600" checked={s.cleanupAfterPublish} disabled={busy} onChange={(e) => setAfterPublish(e.target.checked)} />
          <span>
            <span className="font-medium">Remove media after a post is published</span>
            <span className="block text-xs text-zinc-500">
              Once Instagram confirms a post, its rendered files and the uploaded originals of an as-is post are deleted from this server. A small thumbnail, the caption and the Instagram link stay. Anything another unpublished post or an automation still uses is kept, and failed posts are never touched.
            </span>
          </span>
        </label>
      )}
      <Field label="Keep published videos for (days)" hint="After this many days a published post's video is deleted from this server. Instagram keeps its own copy, and the post stays here with its thumbnail. 0 keeps everything.">
        <div className="flex gap-2">
          <Input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, "").slice(0, 4))} aria-label="Days to keep published videos" className="max-w-32" />
          <Button variant="secondary" disabled={!changed || !valid || busy} onClick={saveDays}>
            Save
          </Button>
        </div>
      </Field>
      {confirming ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40">
          <p>
            Delete the videos of {s.reclaimable.posts} published post{s.reclaimable.posts === 1 ? "" : "s"}
            {s.reclaimable.orphans ? ` and ${s.reclaimable.orphans} leftover folder${s.reclaimable.orphans === 1 ? "" : "s"}` : ""} and free {size(s.reclaimable.bytes)}? This cannot be undone.
          </p>
          <div className="mt-3 flex gap-2">
            <Button variant="danger" disabled={busy} onClick={clean}>
              Delete videos
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="secondary" disabled={busy || !s.reclaimable.bytes} onClick={() => setConfirming(true)}>
          {s.reclaimable.bytes ? `Free up ${size(s.reclaimable.bytes)} now` : "Nothing to clean up"}
        </Button>
      )}
    </div>
  );
}
