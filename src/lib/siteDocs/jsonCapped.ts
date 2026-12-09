// A small JSON body for the office's incident updates (IL-006, Ilies approved 9 Dec 2026): read at most `max` bytes -
// the stream is stopped as soon as it passes the limit, never read in full first - then parsed. -> the object, or a
// status with plain words (413 too big, 400 not JSON). No server imports; `npm test`.
import { readCapped } from "../dailyLog/voiceBody";

export const INCIDENT_BODY_MAX = 16 * 1024;
export async function readJsonCapped(body: ReadableStream<Uint8Array> | null, max = INCIDENT_BODY_MAX): Promise<{ b: Record<string, unknown> } | { error: string; status: number }> {
  const bytes = await readCapped(body, max).catch(() => "TOO_BIG" as const);
  if (bytes === "TOO_BIG") return { error: "That's too much to save at once.", status: 413 };
  let v: unknown;
  try { v = JSON.parse(Buffer.from(bytes).toString("utf8") || "{}"); } catch { return { error: "That couldn't be read - try again.", status: 400 }; }
  return { b: v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {} };
}
