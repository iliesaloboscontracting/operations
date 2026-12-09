import { NextRequest } from "next/server";
import { guardOrCoordinator } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { beforeAfterPhotoResponse } from "@/lib/dailyLog/reportResponses";

// GET /api/day-review/site-logs/before-after?job=<jobId>&id=<photo id> - a before / after site photo (30 Oct 2026)
// for Day Review and the office's daily site report. Manager+ (never a Viewer). Only a photo of that job - a removed
// one too, shown greyed out (SEC-BA-004). The coordinator too since 9 Dec 2026 (Ilies: "full access to the day review,
// including photos for Alex. He should see what I see"); the directors' copy still gets shown photos only.
export const GET = withErrorHandling(async (req: NextRequest) => {
  const denied = await guardOrCoordinator("MANAGER");
  if (denied) return denied;
  return beforeAfterPhotoResponse(req.nextUrl.searchParams.get("job"), req.nextUrl.searchParams.get("id"), { allowRemoved: true }, req);
});
