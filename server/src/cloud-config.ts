// PC side of the split setup: where the hosted Studio lives and the token that opens its render queue.
// Set CLOUD_URL and CLOUD_WORKER_TOKEN in the environment, or cloudUrl / cloudWorkerToken in Settings.
import { getSetting } from "./db.ts";
import { HOSTED } from "./config.ts";

export function cloudConfig(): { url: string; token: string } | undefined {
  if (HOSTED) return undefined;
  const url = (process.env.CLOUD_URL || getSetting("cloudUrl") || "").trim().replace(/\/+$/, "");
  const token = (process.env.CLOUD_WORKER_TOKEN || getSetting("cloudWorkerToken") || "").trim();
  if (!/^https?:\/\//.test(url) || !token) return undefined;
  return { url, token };
}

/**
 * True when this machine only renders for a hosted Studio. Its own scheduler, comment replies and autopilot
 * stay off, otherwise both Studios would publish the same post.
 */
export const workerMode = () => !!cloudConfig();
