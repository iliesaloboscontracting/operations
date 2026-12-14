// One at a time on this server (globalThis, so every route shares it): a docket send, an office status change, and starting a
// draft (VDR-010, 14 Dec 2026 - a burst of first saves each waited on SQLite's write lock and some timed out). What's
// checked inside - the day's cap, the number, the status, the form's mark - is checked and written together.
// NEVER call serial() from inside serial(): the inner one waits for the outer one for ever.
const shared = globalThis as unknown as { __variationChain?: Promise<unknown> };
export function serial<T>(f: () => Promise<T>): Promise<T> {
  const run = (shared.__variationChain ?? Promise.resolve()).then(f, f);
  shared.__variationChain = run.catch(() => undefined);
  return run;
}
