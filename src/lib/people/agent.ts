// The Building Agent login (Operations AI) by its email - shared by the person page's server guard and the Labour page,
// with no server imports so the browser can use it too.
import { BUILDING_AGENT_EMAIL } from "../session";
export const isAgentLogin = (email: string | null | undefined) => (email ?? "").trim().toLowerCase() === BUILDING_AGENT_EMAIL.toLowerCase();
