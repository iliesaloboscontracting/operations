// The Admins-only how-to videos (Ilies 1 Dec 2026: the Estimating video goes "Inside Estimating" - behind the office
// login, Admins only, like Estimating itself; never the public /site/videos route). Not under /site/, so the photos
// tunnel never reaches it - only ops.lobostools.com.mx (Cloudflare Access + this login). Only a slug marked adminOnly
// in lib/howtoVideos.ts is served, from the file name that list gives (the request never reaches a path). Same sealed
// player CSP as the public videos (sandbox, no connections), and never cached.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getCurrentUser } from "@/lib/auth";
import { findAdminHowtoVideo, howtoVideoHeaders } from "@/lib/howtoVideos";

const plain = (status: number, text: string) => new Response(text, {
  status,
  headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const user = await getCurrentUser();
  if (!user) return plain(401, "Not signed in");
  if (user.role !== "ADMIN") return plain(403, "You don't have permission to do that");
  const video = findAdminHowtoVideo((await params).slug);
  if (!video) return plain(404, "Not found");
  let body: Buffer;
  try { body = await readFile(path.join(process.cwd(), "howto-videos", video.file)); } catch { return plain(404, "Not found"); }
  return new Response(new Uint8Array(body.buffer as ArrayBuffer, body.byteOffset, body.byteLength), {
    status: 200,
    headers: howtoVideoHeaders(`"${video.slug}"`, { adminOnly: true }),
  });
}
