// Fleetlog (truck GPS), READ ONLY - who may see it (constitution rule 5, Ilies 9 Dec 2026): Managers and Admins
// (the panel, Refresh, the mapping, the Sign-ins / Timesheets marks) and accounts (the marks on their timesheets view
// only). Never the coordinator, the yard, viewers, the TIMESHEETS login, directors' pages, any site link, or any AI -
// so never the Building Agent login (Operations AI, a MANAGER login known by its email). Plain rules, no server
// imports; the guards are in ./guard.ts.
import { BUILDING_AGENT_EMAIL } from "../session";

type Who = { email: string; role: string };
export const isOperationsAi = (u: Pick<Who, "email">) => (u.email ?? "").trim().toLowerCase() === BUILDING_AGENT_EMAIL.toLowerCase();
// The panel, Refresh now, the vehicle mapping, the Sign-ins page and /timesheets marks.
export const mayUseFleetlog = (u: Who) => (u.role === "MANAGER" || u.role === "ADMIN") && !isOperationsAi(u);
// The marks on accounts' timesheets view (/accounts/timesheets): the ACCOUNTS login and Admins (that page's own guard).
export const mayReadAccountsMarks = (u: Who) => (u.role === "ACCOUNTS" || u.role === "ADMIN") && !isOperationsAi(u);
