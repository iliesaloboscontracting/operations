// Office staff "not signed in" lists on the Sign-ins page (the Office point's noShows / ahead, NI-002).
// Ilies, 30 Nov 2026: "for now turn off the office hours tracking" -> "Stop chasing office staff": the Office QR still
// works and signed office hours still count, but nobody on the Office list is shown as expected / not signed in.
// Off unless OFFICE_NO_SHOWS=on (bring it back with that line in .env and a restart - no code change).
export const officeChasingOn = (env: Record<string, string | undefined> = process.env) =>
  (env.OFFICE_NO_SHOWS ?? "").trim().toLowerCase() === "on";
