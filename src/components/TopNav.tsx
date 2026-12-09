"use client";

import { useCallback, useEffect, useState } from "react";
import { useAutoRefresh } from "@/lib/useAutoRefresh";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, KeyRound, LogOut } from "lucide-react";
import { localISODate } from "@/lib/resource";
import { useAuth } from "./AuthProvider";
import { isOwner } from "@/lib/owner";
import FormModal from "./FormModal";
import GroupedNav, { groupNav, type NavEntry } from "./NavMenu";

export const PRESTARTS_HREF = "/faults?tab=checks";
// Same nav model as the old left Sidebar - just laid out as a single horizontal row.
const OPERATIONS = [
  { href: "/projects", label: "Projects" },
  { href: "/calendar", label: "Calendar" },
  { href: "/command", label: "Allocations" },
  { href: "/requests", label: "Requests" },
  { href: "/office-requests", label: "Directors & accounts" },
  { href: "/purchases", label: "Purchases" },
  { href: "/questions", label: "My questions" },
  { href: "/messages", label: "Messages" },
  // Approvals (/changes; called Changes until 25 Nov 2026) has no tab (Ilies, 3 Nov 2026: "hide the tab only") -
  // /changes (and /approvals) still work from the phone alert link and the Directors "Approvals waiting" box.
  { href: "/completed", label: "Completed" },
  { href: "/day-review", label: "Day Review" },
  { href: "/receipts", label: "Receipts" },
  // Bins (23 Nov 2026): delivered / picked up from the links - Managers and Admins (the coordinator has it on his screen).
  { href: "/bins", label: "Bins" },
  // Variations (25 Nov 2026): variation / day dockets signed on site - Managers and Admins (the coordinator on his screen).
  { href: "/variations", label: "Variations" },
  // Incident reports (25 Nov 2026): the owner only here (filtered below); DIRECTOR logins on the Directors screen.
  { href: "/incidents", label: "Incidents" },
  { href: "/attendance", label: "Sign-ins" },
  // The truck and plant pre-starts (23 Nov 2026, Ilies couldn't find them under Registers -> Faults): the Checks tab
  // straight away. The same people as before - Managers and Admins here (filtered below), the coordinator and the yard
  // on their own screens; the routes refuse everyone else (guardFaults).
  { href: PRESTARTS_HREF, label: "Pre-starts" },
  { href: "/timesheets", label: "Timesheets" },
  // Labour hire hours (11 Nov 2026, Ilies): the hire workers' week by company, to send to the labour hire company.
  { href: "/timesheets/labour-hire", label: "Labour hire hours" },
  { href: "/tracking", label: "Project Tracking" },
  // Production has no tab (Ilies, 8 Nov 2026: "hide the tab only") - /production still works by its address
  // (with Offer to Estimating), and Directors -> Production is unchanged.
  // Documents = document search AND Site documents (plans, SWMS + register, pre-starts, toolbox talks, topic of the
  // week) - one place, no separate "Site documents" tab (Ilies, 26 Nov 2026: "Yes, one place: Documents"). Managers and
  // Admins here (filtered below), the coordinator on his own screen.
  { href: "/documents", label: "Documents" },
  { href: "/assistant", label: "Assistant" },
  { href: "/bugs", label: "Bug Reports" },
];

const REGISTERS = [
  { href: "/plant", label: "Plant & Attachments" },
  { href: "/vehicles", label: "Vehicles" },
  { href: "/labour", label: "Labour" },
  { href: "/hire", label: "Hire" },
  { href: "/tools", label: "Tools" },
  // Vehicle & plant faults and the pre-start checks (8 Nov 2026) - Managers and Admins (the route refuses a Viewer).
  { href: "/faults", label: "Faults" },
];

function NavTab({
  href,
  label,
  active,
  badge,
  badgeTitle = "Projects starting within a week",
}: {
  href: string;
  label: string;
  active: boolean;
  badge?: number;
  badgeTitle?: string;
}) {
  return (
    <Link
      href={href}
      className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm ${
        active
          ? "bg-white/12 font-medium text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]"
          : "text-slate-300 hover:bg-white/5 hover:text-white"
      }`}
    >
      {label}
      {!!badge && (
        <span
          className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-black"
          title={badgeTitle}
        >
          {badge}
        </span>
      )}
    </Link>
  );
}

const Divider = () => <span className="mx-1.5 h-5 w-px shrink-0 self-center bg-white/10" aria-hidden />;

// The Directors and Accounts screens are separate from Operations (Ilies, 27 Oct 2026: like Estimating, "a full
// separate screen"). A director-only or accounts-only login only ever sees its own screen; an Admin who opens
// one sees exactly those tabs too, plus a way back to Operations.
const DIRECTORS = [
  { href: "/directors", label: "Overview" },
  { href: "/directors/waiting", label: "Waiting on you" }, // 10 Nov 2026
  { href: "/directors/tenders", label: "Tenders" }, // 17 Nov 2026
  { href: "/directors/pipeline", label: "Pipeline" },
  { href: "/directors/production", label: "Production" },
  { href: "/directors/budgets", label: "Budgets to approve" },
  { href: "/directors/purchases", label: "Purchases to approve" },
  { href: "/directors/accounts", label: "Accounts data" },
  { href: "/directors/requests", label: "Info requests" },
  { href: "/directors/kpis", label: "How the numbers work" },
  { href: "/directors/queries", label: "My queries" },
  { href: "/messages", label: "Messages" },
  { href: "/directors/lessons", label: "Lessons" },
  { href: "/directors/incidents", label: "Incidents" }, // owner + DIRECTOR logins only (25 Nov 2026) - filtered below
];
const ACCOUNTS = [
  { href: "/accounts", label: "To do" },
  { href: "/accounts/questions", label: "Questions" },
  { href: "/accounts/calendar", label: "Due dates" },
  { href: "/accounts/payroll", label: "Payroll" },
  { href: "/accounts/timesheets", label: "Timesheets" }, // view only + export (2 Nov 2026)
  { href: "/accounts/reimbursements", label: "Reimbursements" },
  { href: "/accounts/labour-cost", label: "Labour cost" },
  { href: "/accounts/invoice-checks", label: "Invoice checks" },
  { href: "/accounts/xero", label: "Accounts data" },
  { href: "/accounts/compliance", label: "Compliance" },
  { href: "/accounts/assets", label: "Assets" },
  { href: "/accounts/purchases", label: "Purchases" },
  { href: "/messages", label: "Messages" },
  { href: "/accounts/tax", label: "Tax estimates" },
];
// The coordinator's screen (Alex, 2 Nov 2026): his dashboard and the pages he may use (lib/roles.ts COORDINATOR_PAGES).
const COORDINATOR = [
  { href: "/coordinator", label: "Dashboard" },
  { href: "/timesheets", label: "Timesheets" },
  { href: "/timesheets/labour-hire", label: "Labour hire hours" }, // view + export (11 Nov 2026)
  { href: "/attendance", label: "Sign-ins" },
  { href: "/day-review", label: "Day Review" },
  { href: "/calendar", label: "Calendar" },
  { href: "/command", label: "Allocations" }, // the live board (Ilies, 6 Dec 2026: "Yes, Alex, live board")
  { href: "/projects", label: "Projects" }, // as a Manager, money included (Ilies, 10 Dec 2026)
  { href: "/completed", label: "Completed" }, // reopen a completed job or project (10 Dec 2026)
  // "Board drafts" taken off 9 Dec 2026 (Ilies: "remove his board draft tab from the system") - he works the live board.
  { href: "/tools", label: "Tools" },
  { href: "/faults", label: "Faults" }, // vehicle & plant faults, pre-start checks (8 Nov 2026)
  { href: PRESTARTS_HREF, label: "Pre-starts" }, // the Checks tab (23 Nov 2026)
  { href: "/hire", label: "Hire" },
  { href: "/bins", label: "Bins" }, // view only (23 Nov 2026)
  { href: "/variations", label: "Variations" }, // signed dockets - he sets the office status (25 Nov 2026)
  { href: "/receipts", label: "Tip dockets" }, // tip dockets only - see and check, with $ (25 Nov 2026)
  { href: "/purchases", label: "Purchases" },
  { href: "/messages", label: "Messages" },
  { href: "/documents", label: "Documents" }, // search + Site documents, one place (Ilies, 26 Nov 2026)
  { href: "/incidents", label: "Incidents" }, // every incident report, read + update (Ilies, 9 Dec 2026: "full access")
];
// The yard computer's screen (Ilies, 4 Nov 2026): the yard jobs, the stock take (Yard Stage B) and the Tools pages
// (lib/roles.ts YARD_PAGES).
const YARD = [
  { href: "/yard", label: "Yard jobs" },
  { href: "/yard/stocktake", label: "Stock take" },
  { href: "/yard/inventory", label: "Consumables" }, // Yard Stage C (4 Nov 2026)
  { href: "/tools", label: "Tools" },
  { href: "/faults", label: "Faults" }, // vehicle & plant faults, pre-start checks (8 Nov 2026)
  { href: PRESTARTS_HREF, label: "Pre-starts" }, // the Checks tab (23 Nov 2026)
];
// The invoices inbox is an Operations page as well as an Accounts tab: an Admin who got there from the
// Accounts screen stays on the Accounts screen.
const SCREEN_KEY = "lobos-screen";

export default function TopNav() {
  const path = usePathname() ?? "";
  const { user, loading, canEdit, isAdmin, isDirector, directorOnly, timesheetsOnly, accountsOnly, coordinatorOnly, yardOnly, signOut } = useAuth();
  const onePage = timesheetsOnly ? "/timesheets" : accountsOnly ? "/accounts" : directorOnly ? "/directors" : coordinatorOnly ? "/coordinator"
    : yardOnly ? "/yard" : null;
  const [changingPw, setChangingPw] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [startingSoon, setStartingSoon] = useState(0);
  const [offHire, setOffHire] = useState(0);
  const [requests, setRequests] = useState(0);
  const [officeRequests, setOfficeRequests] = useState(0);
  // Questions for me (27 Oct 2026): -1 = this login has never been asked, so the tab stays hidden.
  const [myQuestions, setMyQuestions] = useState(-1);
  const refreshQuestions = useCallback(() => {
    if (loading || onePage || !canEdit) return;
    fetch("/api/queries").then((r) => (r.ok ? r.json() : { queries: [] }))
      .then((d: { queries: { canAnswer: boolean; canMarkRead: boolean }[] }) => setMyQuestions(d.queries.length ? d.queries.filter((q) => q.canAnswer || q.canMarkRead).length : -1))
      .catch(() => setMyQuestions(-1));
  }, [loading, onePage, canEdit]);
  useEffect(refreshQuestions, [refreshQuestions, path]);
  useAutoRefresh(refreshQuestions);
  // Messages (office chat, 27 Oct 2026): unread in the Office room and my one-to-ones, on every screen that has the tab.
  const [messages, setMessages] = useState(0);
  const refreshMessages = useCallback(() => {
    if (loading || !user || !["ACCOUNTS", "DIRECTOR", "ADMIN", "MANAGER", "COORDINATOR"].includes(user.role)) return;
    fetch("/api/messages/unread").then((r) => (r.ok ? r.json() : { unread: 0 })).then((d: { unread: number }) => setMessages(d.unread)).catch(() => setMessages(0));
  }, [loading, user]);
  useEffect(refreshMessages, [refreshMessages, path]);
  useEffect(() => {
    window.addEventListener("messages-changed", refreshMessages);
    return () => window.removeEventListener("messages-changed", refreshMessages);
  }, [refreshMessages]);
  useAutoRefresh(refreshMessages);

  // Badge on Calendar: projects starting within a week (refreshed on navigation).
  const refreshBadge = useCallback(() => {
    if (loading || onePage) return; // not known yet, or a one-page role: no badges
    fetch(`/api/alerts?date=${localISODate()}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((a: unknown[]) => setStartingSoon(a.length))
      .catch(() => setStartingSoon(0));
    // Badge on Hire: items overdue / finishing today / within 3 days.
    fetch("/api/hire-alerts")
      .then((r) => (r.ok ? r.json() : { alerts: [] }))
      .then((d: { alerts: unknown[] }) => setOffHire(d.alerts.length))
      .catch(() => setOffHire(0));
    // Badge on Requests: site requests waiting on Ilies (new, seen, sent back).
    fetch("/api/requests?count=1")
      .then((r) => (r.ok ? r.json() : { waiting: 0 }))
      .then((d: { waiting: number }) => setRequests(d.waiting))
      .catch(() => setRequests(0));
    // Badge on Directors & accounts: their queries and actions waiting on a decision.
    fetch("/api/requests?count=1&scope=office")
      .then((r) => (r.ok ? r.json() : { waiting: 0 }))
      .then((d: { waiting: number }) => setOfficeRequests(d.waiting))
      .catch(() => setOfficeRequests(0));
  }, [loading, onePage]);

  useEffect(refreshBadge, [refreshBadge, path]);
  // The Requests page says when a decision changes the count.
  useEffect(() => {
    window.addEventListener("requests-changed", refreshBadge);
    return () => window.removeEventListener("requests-changed", refreshBadge);
  }, [refreshBadge]);
  useAutoRefresh(refreshBadge);

  // The labour hire hours page is its own tab, not part of Timesheets (11 Nov 2026).
  // Pre-starts is an address on the Faults page (?tab=checks) - the Faults tab shows as the one you're on.
  const isActive = (href: string) => path === href || (path.startsWith(href + "/") && !(href === "/timesheets" && path.startsWith("/timesheets/labour-hire")));

  // Which screen this page belongs to. Remembered for the tab, so the invoices inbox opened from the
  // Accounts screen keeps the Accounts tabs, and Messages keeps the Accounts or Directors tabs it was opened
  // from; any other Operations page puts the Operations tabs back.
  const [fromScreen, setFromScreen] = useState<string | null>(null);
  useEffect(() => {
    try {
      if (path === "/accounts" || path.startsWith("/accounts/")) sessionStorage.setItem(SCREEN_KEY, "accounts");
      else if (path === "/directors" || path.startsWith("/directors/")) sessionStorage.setItem(SCREEN_KEY, "directors");
      else if (path !== "/invoices" && path !== "/messages") sessionStorage.removeItem(SCREEN_KEY);
      setFromScreen(sessionStorage.getItem(SCREEN_KEY));
    } catch { setFromScreen(null); }
  }, [path]);
  const fromAccounts = fromScreen === "accounts";
  const screen: "directors" | "accounts" | "coordinator" | "yard" | null = directorOnly ? "directors" : accountsOnly ? "accounts" : coordinatorOnly ? "coordinator"
    : yardOnly ? "yard"
    : isDirector && (isActive("/directors") || (path === "/messages" && fromScreen === "directors")) ? "directors"
    : isAdmin && (isActive("/accounts") || ((path === "/invoices" || path === "/messages") && fromAccounts)) ? "accounts" : null;
  // Incident reports: the owner and DIRECTOR logins only (an Admin with the director tick doesn't get the tab - the API refuses them too).
  const incidentsOk = !!user && (user.role === "DIRECTOR" || isOwner(user.email));
  const screenTabs = screen === "directors" ? DIRECTORS.filter((i) => i.href !== "/directors/incidents" || incidentsOk) : screen === "accounts" ? ACCOUNTS : screen === "coordinator" ? COORDINATOR : screen === "yard" ? YARD : [];
  // Overview also covers a job opened from it; every other tab is its own page or below it.
  const tabActive = (href: string) => (href === "/directors" ? path === "/directors" || path.startsWith("/directors/jobs") : href === "/accounts" ? path === "/accounts"
    : href === "/yard" ? path === "/yard" // the stock take is its own tab
    : href === "/day-review" ? isActive(href) || path.startsWith("/daily-report/") : isActive(href));

  // The Operations tabs this login sees - one list for the flat row and the grouped menus (27 Nov 2026), so both
  // always show exactly the same pages.
  const opsVisible = OPERATIONS.filter((i) => (i.href !== "/tracking" && i.href !== "/invoices" && i.href !== "/assistant" && i.href !== "/attendance" && i.href !== PRESTARTS_HREF && i.href !== "/timesheets" && i.href !== "/timesheets/labour-hire" && i.href !== "/requests" && i.href !== "/office-requests" && i.href !== "/purchases" && i.href !== "/questions" && i.href !== "/messages" && i.href !== "/receipts" && i.href !== "/bins" && i.href !== "/variations" && i.href !== "/incidents" && i.href !== "/documents") || canEdit).filter((i) => i.href !== "/incidents" || incidentsOk).filter((i) => i.href !== "/questions" || myQuestions >= 0);
  const opsBadge = (href: string) => href === "/calendar" ? startingSoon : href === "/requests" ? requests : href === "/office-requests" ? officeRequests : href === "/questions" ? Math.max(myQuestions, 0) : href === "/messages" ? messages : undefined;
  const opsBadgeTitle = (href: string) => href === "/requests" ? "Site requests waiting on a decision, and reminders due" : href === "/office-requests" ? "Directors and accounts queries and actions waiting on a decision" : href === "/calendar" ? "Projects starting within a week" : href === "/questions" ? "Questions for you" : href === "/messages" ? "Unread messages" : undefined;
  const regVisible = REGISTERS.filter((i) => i.href !== "/faults" || canEdit);
  // Grouped menus from 768 px wide up (NavMenu.tsx): the Operations screen and the coordinator's screen, the two with
  // too many tabs. Since 28 Nov 2026 the big screen too (Ilies: "can we do the same type of drop downs on the tabs for the
  // big screen set up" - "looks much more cleaner and organised"). Phones keep the flat row; so do the Directors,
  // Accounts and Yard screens.
  const grouped: NavEntry[] | null = loading || (!!onePage && !coordinatorOnly) ? null
    : screen === "coordinator"
      ? groupNav(screenTabs.map((i) => ({ href: i.href, label: i.label, active: tabActive(i.href), badge: i.href === "/messages" ? messages : undefined, badgeTitle: i.href === "/messages" ? "Unread messages" : undefined })))
    : screen ? null
    : groupNav([
        ...opsVisible.map((i) => ({ href: i.href, label: i.label, active: isActive(i.href), badge: opsBadge(i.href), badgeTitle: opsBadgeTitle(i.href) })),
        ...regVisible.map((i) => ({ href: i.href, label: i.label, active: isActive(i.href), badge: i.href === "/hire" ? offHire : undefined, badgeTitle: i.href === "/hire" ? "Hire coming off hire within 3 days, or overdue" : undefined })),
        ...(isAdmin ? [{ href: "/estimating", label: "Estimating", active: false, external: true }, { href: "/users", label: "Users", active: isActive("/users") }] : []),
      ]);

  return (
    <nav className="relative z-30 flex h-14 w-full shrink-0 items-center border-b-[3px] border-brand-500 bg-sidebar px-3 shadow-soft">
      <Link href={onePage ?? (screen ? `/${screen}` : "/projects")} className="mr-3 flex shrink-0 items-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-dark.png" alt="Lobos Contracting" width={400} height={96} className="h-8 w-auto" />
      </Link>

      {grouped && (
        <div className="hidden min-w-0 flex-1 items-center gap-0.5 overflow-x-auto py-1.5 min-[768px]:flex" data-testid="nav-grouped">
          {!screen && isDirector && (
            <>
              <NavTab href="/directors" label="Directors" active={isActive("/directors")} />
              <Divider />
            </>
          )}
          {!screen && isAdmin && (
            <>
              <NavTab href="/accounts" label="Accounts" active={isActive("/accounts")} />
              <Divider />
            </>
          )}
          <GroupedNav entries={grouped} />
        </div>
      )}

      <div className={`flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto py-1.5 ${grouped ? "min-[768px]:hidden" : ""}`} data-testid="nav-flat">
        {loading ? null : screen ? (
          <>
            {!onePage && (
              <>
                <NavTab href="/projects" label="← Operations" active={false} />
                <Divider />
              </>
            )}
            {screenTabs.map((i) => <NavTab key={i.href} href={i.href} label={i.label} active={tabActive(i.href)} badge={i.href === "/messages" ? messages : undefined} badgeTitle={i.href === "/messages" ? "Unread messages" : undefined} />)}
          </>
        ) : onePage ? (
          <NavTab href={onePage} label="Timesheets" active={isActive(onePage)} />
        ) : (<>
        {isDirector && (
          <>
            <NavTab href="/directors" label="Directors" active={isActive("/directors")} />
            <Divider />
          </>
        )}
        {isAdmin && (
          <>
            <NavTab href="/accounts" label="Accounts" active={isActive("/accounts")} />
            <Divider />
          </>
        )}
        {opsVisible.map((i) => (
          <NavTab
            key={i.href}
            href={i.href}
            label={i.label}
            active={isActive(i.href)}
            badge={i.href === "/calendar" ? startingSoon : i.href === "/requests" ? requests : i.href === "/office-requests" ? officeRequests : i.href === "/questions" ? Math.max(myQuestions, 0) : i.href === "/messages" ? messages : undefined}
            badgeTitle={i.href === "/requests" ? "Site requests waiting on a decision, and reminders due" : i.href === "/office-requests" ? "Directors and accounts queries and actions waiting on a decision" : undefined}
          />
        ))}
        <Divider />
        {regVisible.map((i) => (
          <NavTab
            key={i.href}
            href={i.href}
            label={i.label}
            active={isActive(i.href)}
            badge={i.href === "/hire" ? offHire : undefined}
            badgeTitle="Hire coming off hire within 3 days, or overdue"
          />
        ))}
        {isAdmin && (
          <>
            <Divider />
            {/* Estimating is its own app behind /estimating (a full page load, not client navigation). */}
            <a href="/estimating" className="flex shrink-0 items-center whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm text-slate-300 hover:bg-white/5 hover:text-white">
              Estimating
            </a>
            <NavTab href="/users" label="Users" active={isActive("/users")} />
          </>
        )}
        </>)}
      </div>

      {user && (
        <div className="relative ml-2 shrink-0">
          <button
            onClick={() => setMenuOpen((o) => !o)}
            title={`${user.name} (${user.role.charAt(0) + user.role.slice(1).toLowerCase()})`}
            aria-label={`${user.name} - account menu`}
            className={`flex items-center gap-2 rounded-full py-1.5 pl-3 pr-2 ${
              menuOpen ? "bg-white/10" : "hover:bg-white/5"
            }`}
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">
              {user.name.charAt(0).toUpperCase()}
            </span>
            {/* Laptop widths (27 Nov 2026): just the initial, so every menu fits; the name and role are in the tooltip. */}
            <div className="min-w-0 text-left min-[768px]:max-[1439px]:hidden">
              <div className="truncate text-xs font-medium text-white">{user.name}</div>
              <div className="truncate text-[10px] text-slate-400">
                {user.role.charAt(0) + user.role.slice(1).toLowerCase()}
              </div>
            </div>
            <ChevronDown size={14} className={`shrink-0 text-slate-400 transition-transform ${menuOpen ? "rotate-180" : ""}`} />
          </button>
          {menuOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
              <div className="animate-modal-in absolute right-0 top-full z-20 mt-2 w-56 overflow-hidden rounded-xl border border-white/10 bg-sidebar py-1 shadow-soft-lg">
                <div className="truncate border-b border-white/10 px-3 py-2.5 text-[11px] text-slate-400">
                  {user.email}
                </div>
                <button
                  onClick={() => {
                    setChangingPw(true);
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-300 hover:bg-white/5 hover:text-white"
                >
                  <KeyRound size={14} className="shrink-0 text-slate-500" />
                  Change password
                </button>
                <button
                  onClick={signOut}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-300 hover:bg-red-500/10 hover:text-red-400"
                >
                  <LogOut size={14} className="shrink-0 text-slate-500" />
                  Sign out
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {changingPw && (
        <FormModal
          title="Change password"
          fields={[
            { key: "current", label: "Current password", type: "password", required: true, full: true },
            { key: "next", label: "New password (8+ characters)", type: "password", required: true, full: true },
          ]}
          initial={{ current: "", next: "" }}
          onSave={async (v) => {
            const res = await fetch("/api/auth/password", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(v),
            });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(j.error || "Couldn't change password");
          }}
          onClose={() => setChangingPw(false)}
        />
      )}
    </nav>
  );
}
