"use client";

import { useCallback, useEffect, useState, use } from "react";
import { ArrowLeft, BookOpen, Camera, Car, CirclePlay, ClipboardList, Container, ListChecks, Loader2, NotebookPen, PackageCheck, QrCode as QrIcon, ImagePlus, ClipboardCheck, FilePen, FolderOpen, ReceiptText, ScanLine, Send, ShoppingCart, Truck, Wrench, Wallet } from "lucide-react";
import YardJobs from "@/components/yard/YardJobs";
import PhotoPicker from "@/components/tools/PhotoPicker";
import DailyLog from "@/components/site/DailyLog";
import { GuideLink, WhatsNewCard } from "@/components/site/LogGuide";
import type { LogCardDTO } from "@/lib/dailyLog/types";
import SignInCrew from "@/components/site/SignInCrew";
import { MyRequests, RequestForm } from "@/components/site/SiteRequests";
import TodoList from "@/components/site/TodoList";
import MyPurchases from "@/components/purchases/MyPurchases";
import HireCheck from "@/components/site/HireCheck";
import { AddReceipt, MyReceipts } from "@/components/site/Receipts";
import Reimburse from "@/components/site/Reimburse";
import Bins from "@/components/site/Bins";
import Collections from "@/components/site/Collections";
import ApproveHours from "@/components/site/ApproveHours";
import SiteQuestions from "@/components/site/SiteQuestions";
import CrewMessages from "@/components/site/CrewMessages";
import { HowToGuideView } from "@/components/site/HowToGuide";
import { guideForLink } from "@/lib/howTo";
import { HOWTO_DRIVER_LIST_PATH, HOWTO_LIST_PATH, howtoVideosFor } from "@/lib/howtoVideos";
import CheckResultView from "@/components/tools/CheckResultView";
import ToolboxTickList from "@/components/site/ToolboxTickList";
import ReportFault from "@/components/site/ReportFault";
import InstallApp from "@/components/InstallApp";
import SiteBrand from "@/components/site/SiteBrand";
import PushToggle from "@/components/PushToggle";
import { serverErrorMessage } from "@/lib/apiFetch";
import type { CheckResult } from "@/lib/toolboxCheck";

// Site photos: the page a supervisor opens from their private link (saved to
// their phone's home screen). It can only send photos - register a tool,
// check their toolbox, report a fault. No login; the link is the key.

type SiteTool = { id: string; tag: string; name: string; brand: string | null; model: string | null; serialNumber: string | null; condition: string };
type SiteInfo = {
  person: string;
  kind: "SUPERVISOR" | "OFFICE" | "HANDOVER" | "DRIVER"; // DRIVER: receipts only (26 Oct 2026)
  shared?: boolean;
  toolboxes: { id: string; name: string; tools: SiteTool[] }[];
  openRequests: number;
  needsAnswer: number;
  todo: number;
  hireItems: number;
  hireToCheck: number;
  dailyLog?: LogCardDTO; // only on the daily log pilot's links (Task K)
  guide?: number; // the daily log guide's version - only on links with the daily log (30 Oct 2026)
  receiptsToday?: number; // supervisor and driver links (Receipts)
  yardJobs?: number; // the yard's shared link: jobs to get ready (4 Nov 2026)
  readyToCollect?: number; // a supervisor's link: their requests ready at the yard
  collections?: number; // supervisor and driver links: yard jobs the owner allocated them to bring (30 Nov 2026)
  variations?: boolean; // variation / day dockets - supervisor and hand-over links (25 Nov 2026)
  siteDocs?: { toolboxDue: boolean; jobs: number }; // site documents - supervisor and hand-over links (25 Nov 2026)
};
type Mode = "home" | "register" | "check" | "checkPhotos" | "fault" | "signin" | "request" | "requests" | "todo" | "purchases" | "hire" | "log" | "receipt" | "receipts" | "hours" | "reimburse" | "yard" | "bins" | "howto" | "collections";

const input =
  "w-full rounded-lg border border-edge bg-panel2 px-3 py-2.5 text-base text-gray-200 placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-brand-500/40 focus:border-brand-500";
const primary = "flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-3 text-base font-semibold text-white disabled:opacity-50";

export default function SitePhotosPage({ params: paramsP }: { params: Promise<{ token: string }> }) {
  const params = use(paramsP);
  const api = `/api/site/${params.token}`;
  const [info, setInfo] = useState<SiteInfo | null>(null);
  const [dead, setDead] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("home");
  const [flash, setFlash] = useState<string | null>(null);
  const [who, setWho] = useState("");
  useEffect(() => setWho(getWho()), []);
  // A tapped alert opens ".../site/<link>?go=signin" - straight to crew sign-in
  // (or ?go=log - the 19:00 daily log reminder).
  useEffect(() => {
    const go = new URLSearchParams(window.location.search).get("go");
    // ?go=yard - a new yard job alert on the yard's link; ?go=requests - "ready for collection" (4 Nov 2026).
    // ?go=docs - "New SWMS for <project>" (Ilies, 26 Nov 2026): straight to Site documents.
    // ?go=collections - "New collection" (yard collections, 30 Nov 2026): straight to Collections for you.
    // ?go=variation - "still needs the client's signature" (Ilies, 14 Dec 2026): the drafts, on the variation docket screen.
    if (go === "variation") { window.location.href = `${window.location.pathname.replace(/\/+$/, "")}/variation`; return; }
    if (go === "docs") { window.location.href = `${window.location.pathname.replace(/\/+$/, "")}/documents`; return; }
    if (go === "signin" || go === "log" || go === "purchases" || go === "yard" || go === "requests" || go === "collections") {
      setMode(go);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  const load = useCallback(async () => {
    const res = await fetch(api);
    if (!res.ok) return setDead(await serverErrorMessage(res, "This link isn't working. Ask the office for a new one."));
    setInfo(await res.json());
  }, [api]);
  useEffect(() => {
    load();
  }, [load]);

  // Tool features need a toolbox (or the office link); a hand-over link only runs sign-in.
  const hasTools = !!info && info.kind === "SUPERVISOR" && info.toolboxes.length > 0;
  const driver = info?.kind === "DRIVER";
  const sendsReceipts = !!info && (info.kind === "SUPERVISOR" || info.kind === "DRIVER");
  // The yard's shared phone link (an OFFICE link with no person): yard jobs + tools capture (Ilies, 4 Nov 2026).
  const yard = !!info && info.kind === "OFFICE" && !!info.shared;
  // "How to use" (24 Nov 2026): DRIVER, SUPERVISOR and HANDOVER links only - never POSTER or OFFICE. Static words, no fetch.
  const howTo = info ? guideForLink(info.kind, !!info.shared) : null;

  const finished = (message: string) => {
    setFlash(message);
    setMode("home");
    window.scrollTo(0, 0);
    load();
  };

  return (
    <div className="mx-auto min-h-screen max-w-md px-4 pb-10 pt-5">
      <div className="mb-5 flex items-center justify-between">
        <SiteBrand />
        {info && <span className="text-sm text-gray-400">{info.person}</span>}
      </div>

      {dead ? (
        <div className="rounded-xl border border-edge bg-panel p-5 text-center text-sm text-gray-300">{dead}</div>
      ) : !info ? (
        <div className="py-16 text-center text-sm text-gray-500"><Loader2 className="mx-auto animate-spin" /></div>
      ) : mode === "home" ? (
        <>
          <h1 className="mb-1 text-xl font-semibold text-gray-100">{info.kind === "OFFICE" ? (info.shared ? "Yard" : "Office") : info.kind === "HANDOVER" ? "Crew sign-in" : driver ? "Receipts & bins" : "Site"}</h1>
          <p className="mb-4 text-sm text-gray-500">
            {info.kind === "OFFICE"
              ? info.shared
                ? "Yard jobs from site - get them ready for collection - and adding tools to the Lobos inventory."
                : "Your to-do from site requests, and adding tools to the inventory."
              : info.kind === "HANDOVER"
                ? "You're running sign-in for today - this link stops working tonight."
                : driver
                  ? "Photograph tip dockets and fuel receipts when you get them, and bins when you drop them off or pick them up."
                : hasTools
                  ? `Crew sign-in, requests, and tools for ${info.toolboxes.map((b) => b.name).join(", ")}.`
                  : "Crew sign-in and requests for your jobs."}
          </p>
          {info.shared && (
            <label className="mb-4 block">
              <span className="mb-1 block text-sm text-gray-300">Your name</span>
              <input
                className={input}
                placeholder="So the office knows who added it"
                value={who}
                onChange={(e) => {
                  setWho(e.target.value);
                  saveWho(e.target.value);
                }}
              />
            </label>
          )}
          {info.guide && <WhatsNewCard version={info.guide} />}
          <InstallApp appName={info.kind === "OFFICE" && !info.shared ? "Lobos Office" : "Lobos Site"} />
          {info.kind !== "OFFICE" && !driver && (
            <div className="mb-4 rounded-xl border border-edge bg-panel p-3">
              <div className="text-sm font-semibold text-gray-100">{info.dailyLog ? "Reminders" : "Shift alerts"}</div>
              <p className="mb-2 text-xs text-gray-500">
                An alert 15 minutes before your shift starts, and at the finish time if anyone is still signed in
                {info.dailyLog ? ", and at 7pm if a job has no daily log or before/after photos." : "."}
                {info.variations ? " One reminder too if a variation docket draft has waited 3 days for the client's signature." : ""}
              </p>
              <PushToggle api={`${api}/push`} sw="/site/sw.js" home={`/site/${params.token}`} align="start" />
            </div>
          )}
          {/* Yard collections (30 Nov 2026): a driver's link can turn on alerts for "New collection" (nothing else is sent to it). */}
          {driver && (
            <div className="mb-4 rounded-xl border border-edge bg-panel p-3">
              <div className="text-sm font-semibold text-gray-100">Collection alerts</div>
              <p className="mb-2 text-xs text-gray-500">An alert on this phone when the office gives you gear to collect from the yard.</p>
              <PushToggle api={`${api}/push`} sw="/site/sw.js" home={`/site/${params.token}`} align="start" />
            </div>
          )}
          {yard && (
            <div className="mb-4 rounded-xl border border-edge bg-panel p-3">
              <div className="text-sm font-semibold text-gray-100">Yard job alerts</div>
              <p className="mb-2 text-xs text-gray-500">An alert on this phone when a supervisor or the office sends the yard a job.</p>
              <PushToggle api={`${api}/push`} sw="/site/sw.js" home={`/site/${params.token}`} align="start" />
            </div>
          )}
          {flash && <div className="mb-4 rounded-xl bg-emerald-500/15 px-4 py-3 text-sm text-emerald-300">✓ {flash}</div>}
          {/* Message at sign-in (23 Nov 2026): the office's notes for this link's own person - SUPERVISOR / DRIVER links only. */}
          {(info.kind === "SUPERVISOR" || driver) && <CrewMessages source={{ api }} className="mb-4" />}
          {!info.shared && info.kind !== "HANDOVER" && !driver && <SiteQuestions api={api} />}
          <div className="space-y-3">
            {/* Yard collections (Ilies, 30 Nov 2026): gear the owner allocated this person to bring from the yard to site. */}
            {sendsReceipts && !!info.collections && (
              <Big icon={<PackageCheck size={22} />} title="Collections for you" text={`${info.collections} to bring from the yard to site`} count={info.collections} alert onClick={() => { setFlash(null); setMode("collections"); }} />
            )}
            {sendsReceipts && (<>
              <Big icon={<ImagePlus size={22} />} title="Add receipt" text="Tip docket or fuel - a photo when you get it" onClick={() => { setFlash(null); setMode("receipt"); }} />
              <Big icon={<ReceiptText size={22} />} title="My receipts" text={info.receiptsToday ? `${info.receiptsToday} sent today` : "What you sent today"} onClick={() => { setFlash(null); setMode("receipts"); }} />
              <Big icon={<Wallet size={22} />} title="Reimbursement" text="Paid for something yourself? Get it back" onClick={() => { setFlash(null); setMode("reimburse"); }} />
              {/* Bins (Ilies, 23 Nov 2026): the same links as receipts - supervisors and drivers, never a hand-over link. */}
              <Big icon={<Container size={22} />} title="Bins" text={driver ? "Delivered, picked up or a tipper load - a photo each time" : "Delivered or picked up - a photo each time"} onClick={() => { setFlash(null); setMode("bins"); }} />
              {/* Regional travel (Ilies, 24 Nov 2026): only SUPERVISOR / DRIVER link-holders record travel - Start travel /
                  Travelling home on the travel page (the phone's travel pass still proves who it is - AT-001). */}
              <Big icon={<Car size={22} />} title="Regional travel" text="Own car or ute, or riding as a passenger: Start travel / Travelling home" onClick={() => { window.location.href = "/site/in/travel"; }} />
            </>)}
            {info.kind !== "OFFICE" && !driver && (
              <Big icon={<QrIcon size={22} />} title="Sign in crew" text="Show the QR - crew scan it to sign in or out" onClick={() => { setFlash(null); setMode("signin"); }} />
            )}
            {info.dailyLog && info.dailyLog.jobs > 0 && (
              <Big
                icon={<NotebookPen size={22} />}
                title="Daily log"
                text={info.dailyLog.logged >= info.dailyLog.jobs && info.dailyLog.lastAt
                  ? `Logged ${new Date(info.dailyLog.lastAt).toLocaleTimeString("en-AU", { timeZone: "Australia/Sydney", hour: "numeric", minute: "2-digit" })} ✓${info.dailyLog.progressDue ? " · progress due this week" : ""}`
                  : `Not done today - about a minute${info.dailyLog.progressDue ? " · progress due this week" : ""}`}
                count={info.dailyLog.jobs - info.dailyLog.logged}
                alert={info.dailyLog.logged < info.dailyLog.jobs}
                onClick={() => { setFlash(null); setMode("log"); }}
              />
            )}
            {info.guide && <div className="-mt-1 text-center"><GuideLink /></div>}
            {info.dailyLog && info.dailyLog.jobs === 0 && info.dailyLog.progressDue && (
              <Big icon={<NotebookPen size={22} />} title="Progress this week" text="% complete for your jobs - due this week" alert onClick={() => { setFlash(null); setMode("log"); }} />
            )}
            {/* Accounts stage 2: the supervisor approves the day's hours after sign-out (supervisor links only). */}
            {info.kind === "SUPERVISOR" && (
              <Big icon={<ClipboardCheck size={22} />} title="Approve hours" text="Check your crew's hours for the day and approve" onClick={() => { setFlash(null); setMode("hours"); }} />
            )}
            {/* Variation / day docket (Ilies, 25 Nov 2026): supervisor and hand-over links only - its own page. */}
            {info.variations && (info.kind === "SUPERVISOR" || info.kind === "HANDOVER") && (
              <Big icon={<FilePen size={22} />} title="Variation docket" text="Extra work, labour hire, materials, rubbish - the client signs on your phone" onClick={() => { window.location.href = `/site/${params.token}/variation`; }} />
            )}
            {/* Site documents (Ilies, 25 Nov 2026): supervisor and hand-over links only - plans, SWMS, pre-start, toolbox talk,
                incident report - its own page. */}
            {info.siteDocs && (info.kind === "SUPERVISOR" || info.kind === "HANDOVER") && (
              <Big icon={<FolderOpen size={22} />} title="Site documents"
                text={info.siteDocs.jobs === 0 ? "Plans, SWMS, pre-start, toolbox talk, incident report" : info.siteDocs.toolboxDue ? "Toolbox talk due this week · plans, SWMS, pre-start, incidents" : "Toolbox talk done this week ✓ · plans, SWMS, pre-start, incidents"}
                alert={info.siteDocs.jobs > 0 && info.siteDocs.toolboxDue}
                onClick={() => { window.location.href = `/site/${params.token}/documents`; }} />
            )}
            {info.kind !== "OFFICE" && !driver && (<>
              <Big icon={<Send size={22} />} title="Make a request" text="Labour, trucks, hire, tools, materials - straight to the office" onClick={() => { setFlash(null); setMode("request"); }} />
              <Big
                icon={<ClipboardList size={22} />}
                title="My requests"
                text={info.needsAnswer
                  ? `The office has a question on ${info.needsAnswer}`
                  : info.readyToCollect
                    ? `${info.readyToCollect} ready to collect at the yard`
                    : info.openRequests ? `${info.openRequests} open - see where they're up to` : "See where they're up to"}
                count={info.needsAnswer || info.readyToCollect || info.openRequests}
                alert={info.needsAnswer > 0 || !!info.readyToCollect}
                onClick={() => { setFlash(null); setMode("requests"); }}
              />
              {info.hireItems > 0 && (
                <Big
                  icon={<Truck size={22} />}
                  title="Hire on my site"
                  text={info.hireToCheck ? `${info.hireToCheck} to check - still needed?` : `${info.hireItems} on hire - all checked`}
                  count={info.hireToCheck}
                  alert={info.hireToCheck > 0}
                  onClick={() => { setFlash(null); setMode("hire"); }}
                />
              )}
            </>)}
            {yard && (
              <Big
                icon={<PackageCheck size={22} />}
                title="Yard jobs"
                text={info.yardJobs ? `${info.yardJobs} to get ready for site` : "What site needs from the yard"}
                count={info.yardJobs}
                alert={!!info.yardJobs}
                onClick={() => { setFlash(null); setMode("yard"); }}
              />
            )}
            {info.kind === "OFFICE" && !info.shared && (
              <Big icon={<ListChecks size={22} />} title="My to-do" text={info.todo ? `${info.todo} to action` : "Requests the office hands you"} count={info.todo} onClick={() => { setFlash(null); setMode("todo"); }} />
            )}
            {/* Stage 6: purchase and hire requests - personal office link only. Since 2 Nov 2026 (Ilies) the one link
                screen that may show prices: the person's own requests, description and suppliers' quotes
                (lib/purchases/quotes.ts linkMayCarryMoney). Accounts' own amount never shows; every other screen
                of every link stays money-free. */}
            {info.kind === "OFFICE" && !info.shared && (
              <Big icon={<ShoppingCart size={22} />} title="Ask to buy or hire something" text="With suppliers' quotes, and see your requests" onClick={() => { setFlash(null); setMode("purchases"); }} />
            )}
            {(info.kind === "OFFICE" || hasTools) && (<>
            <Big icon={<Camera size={22} />} title="Add a tool" text="Photos and/or type the details" onClick={() => { setFlash(null); setMode("register"); }} />
            <Big icon={<ScanLine size={22} />} title={info.kind === "OFFICE" ? "Check a toolbox" : "Check my toolbox"} text={info.kind === "OFFICE" ? "Photo of the tools laid out" : "Tick each tool: here or missing"} onClick={() => { setFlash(null); setMode("check"); }} />
            </>)}
            {/* Report a fault on ANY Lobos tool (Ilies, 27 Nov 2026 - "Any tool, plus 'not in the list'"): on every
                supervisor's link, toolbox or not - an empty toolbox no longer stops a fault being sent. */}
            {info.kind === "SUPERVISOR" && (
              <Big icon={<Wrench size={22} />} title="Report a fault" text="Not working, damaged, needs a Hilti swap" onClick={() => { setFlash(null); setMode("fault"); }} />
            )}
            {howTo && (
              <Big icon={<BookOpen size={22} />} title="How to use" text={driver ? "Signing in, truck checks, receipts and bins - step by step" : "What each button does - step by step"} onClick={() => { setFlash(null); setMode("howto"); window.scrollTo(0, 0); }} />
            )}
            {/* How-to videos (Ilies asked 26 Nov 2026): the narrated players at /site/videos - token-free addresses, no login,
                no money. Supervisor and hand-over links get the list; a driver link gets the driver videos (1 Dec 2026). */}
            {(info.kind === "SUPERVISOR" || info.kind === "HANDOVER") && (
              <Big icon={<CirclePlay size={22} />} title="Watch how-to videos" text={`Short videos with a voice-over: ${howtoVideosFor("supervisor").map((v) => v.short).join(", ")}`} onClick={() => { window.location.href = HOWTO_LIST_PATH; }} />
            )}
            {driver && (
              <Big icon={<CirclePlay size={22} />} title="Watch how-to videos" text={`Short videos with a voice-over: ${howtoVideosFor("driver").map((v) => v.short).join(", ")}`} onClick={() => { window.location.href = HOWTO_DRIVER_LIST_PATH; }} />
            )}
          </div>
          <p className="mt-8 text-center text-xs text-gray-600">
            Tip: add this page to your home screen (Share → Add to Home Screen) so it opens like an app. Don&apos;t share your link.
          </p>
        </>
      ) : (
        <>
          <button onClick={() => setMode(mode === "checkPhotos" ? "check" : "home")} className="mb-4 flex items-center gap-1 text-sm text-gray-400">
            <ArrowLeft size={16} /> Back
          </button>
          {mode === "register" && <RegisterTool api={api} info={info} onDone={finished} />}
          {/* Check my toolbox (Ilies, 25 Nov 2026): a supervisor ticks each tool Here / Missing; the photo check is
              behind "Use photos instead". The office link keeps the photo check as before. */}
          {mode === "check" && info.kind === "SUPERVISOR" && <ToolboxTickList api={api} toolboxes={info.toolboxes} onUsePhotos={() => setMode("checkPhotos")} />}
          {(mode === "checkPhotos" || (mode === "check" && info.kind !== "SUPERVISOR")) && <CheckBox api={api} info={info} />}
          {mode === "fault" && <ReportFault api={api} toolboxes={info.toolboxes} post={post} onDone={finished} />}
          {mode === "signin" && <SignInCrew api={api} />}
          {mode === "request" && <RequestForm api={api} who={who} onDone={finished} />}
          {mode === "requests" && <MyRequests api={api} />}
          {mode === "todo" && <TodoList api={api} />}
          {mode === "purchases" && <MyPurchases base={`${api}/purchases`} />}
          {mode === "hire" && <HireCheck api={api} onChange={load} />}
          {mode === "log" && <DailyLog api={api} onDone={finished} />}
          {mode === "receipt" && <AddReceipt api={api} onDone={finished} />}
          {mode === "receipts" && <MyReceipts api={api} />}
          {mode === "reimburse" && <Reimburse api={api} onDone={finished} />}
          {mode === "bins" && <Bins api={api} onDone={finished} />}
          {mode === "collections" && <Collections api={api} onChange={load} />}
          {mode === "hours" && <ApproveHours api={api} onDone={finished} />}
          {mode === "howto" && howTo && <HowToGuideView guide={howTo} onBack={() => { setMode("home"); window.scrollTo(0, 0); }} />}
          {mode === "yard" && (
            <>
              <h1 className="mb-1 text-xl font-semibold text-gray-100">Yard jobs</h1>
              {yard && (
                <label className="mb-3 block">
                  <span className="mb-1 block text-sm text-gray-300">Your name</span>
                  <input className={input} placeholder="So the office knows who did it" value={who} onChange={(e) => { setWho(e.target.value); saveWho(e.target.value); }} />
                </label>
              )}
              <YardJobs api={`${api}/yard`} who={who} shared />
            </>
          )}
        </>
      )}
    </div>
  );
}

function Big({ icon, title, text, count, alert, onClick }: { icon: React.ReactNode; title: string; text: string; count?: number; alert?: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-4 rounded-2xl border border-edge bg-panel p-4 text-left active:scale-[0.99]">
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand-600/20 text-brand-300">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-base font-semibold text-gray-100">{title}</span>
        <span className={`block text-sm ${alert ? "text-amber-300" : "text-gray-500"}`}>{text}</span>
      </span>
      {!!count && <span className={`rounded-full px-2 py-0.5 text-sm font-semibold ${alert ? "bg-amber-500 text-black" : "bg-brand-600 text-white"}`}>{count}</span>}
    </button>
  );
}

// On a shared link (Yard) the person's name is kept on this phone and sent
// with everything, so the office can see who added a tool.
const WHO_KEY = "lobos-site-who";
function getWho() {
  try {
    return localStorage.getItem(WHO_KEY) ?? "";
  } catch {
    return "";
  }
}
function saveWho(v: string) {
  try {
    localStorage.setItem(WHO_KEY, v);
  } catch {}
}

async function post(api: string, body: Record<string, unknown>) {
  const res = await fetch(`${api}/submit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, who: getWho() }) });
  if (!res.ok) throw new Error(await serverErrorMessage(res, "Couldn't send - check your signal and try again."));
  return res.json();
}

type ToolForm = {
  name: string; brand: string; model: string; serialNumber: string; itemNo: string; manufactured: string;
  condition: string; conditionNotes: string; notes: string; ownership: string; fleetRef: string; toolboxId: string;
};
const BLANK_TOOL: ToolForm = {
  name: "", brand: "", model: "", serialNumber: "", itemNo: "", manufactured: "",
  condition: "Good", conditionNotes: "", notes: "", ownership: "OWNED", fleetRef: "", toolboxId: "",
};

// Adding a tool: 1) photos and/or typed details -> 2) check what was read,
// fix anything, then "Add to inventory". It goes straight into the inventory.
function RegisterTool({ api, info, onDone }: { api: string; info: SiteInfo; onDone: (m: string) => void }) {
  const office = info.kind === "OFFICE";
  const [step, setStep] = useState<"photos" | "details">("photos");
  const [plate, setPlate] = useState<string | null>(null);
  const [cond, setCond] = useState<string | null>(null);
  const [form, setForm] = useState<ToolForm>({ ...BLANK_TOOL, toolboxId: office ? "" : info.toolboxes[0]?.id ?? "" });
  const [plateUnreadable, setPlateUnreadable] = useState(false);
  const [unsure, setUnsure] = useState<string[]>([]);
  const [warning, setWarning] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof ToolForm) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function next() {
    setError(null);
    setWarning(null);
    if (!plate && !cond) return setStep("details");
    setBusy(true);
    try {
      const r = await post(api, { kind: "READ", platePhotoId: plate, conditionPhotoId: cond });
      const x = r.reading;
      setForm((f) => ({
        ...f,
        name: x.toolType || f.name,
        brand: x.brand || f.brand,
        model: x.model || f.model,
        serialNumber: x.serialNumber || f.serialNumber,
        itemNo: x.itemNo || f.itemNo,
        manufactured: x.manufactured || f.manufactured,
        condition: x.conditionSuggestion === "Unclear" ? f.condition : x.conditionSuggestion,
        conditionNotes: x.damage || f.conditionNotes,
        notes: x.specs || f.notes,
      }));
      setUnsure([...(x.uncertainFields ?? []), ...(plate && !x.serialNumber ? ["serialNumber"] : [])]);
      setWarning(r.duplicate);
      setStep("details");
    } catch (e) {
      // Reading failed - carry on and type it in.
      setError((e as Error).message);
      setStep("details");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await post(api, {
        kind: "REGISTER",
        fields: form,
        plateUnreadable,
        platePhotoId: plate,
        conditionPhotoId: cond,
        toolboxId: form.toolboxId || null,
      });
      onDone(r.message);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const field = (k: keyof ToolForm, label: string, placeholder = "") => (
    <label className="block">
      <span className="mb-1 flex items-center gap-1 text-sm text-gray-300">
        {label}
        {unsure.includes(k === "name" ? "toolType" : k) && <span className="rounded bg-amber-500/15 px-1 text-[11px] font-semibold text-amber-500">check this</span>}
      </span>
      <input className={input} placeholder={placeholder} value={form[k]} onChange={set(k)} />
    </label>
  );

  if (step === "photos") {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold text-gray-100">Add a tool</h1>
        <p className="text-sm text-gray-400">Take the photos and the details are read for you - or skip the photos and type them in.</p>
        <PhotoPicker big kind="PLATE" uploadUrl={`${api}/photos`} label="1. Rating plate photo" hint="Close up, in focus, no glare. Take the battery off if the plate is under it." photoId={plate} onChange={setPlate} />
        <PhotoPicker big kind="CONDITION" uploadUrl={`${api}/photos`} label="2. Whole tool photo" hint="Show any damage or wear." photoId={cond} onChange={setCond} />
        {error && <div className="rounded-lg bg-red-900/30 px-3 py-2 text-sm text-red-300">{error}</div>}
        <button className={primary} disabled={busy} onClick={next}>
          {busy && <Loader2 size={18} className="animate-spin" />} {busy ? "Reading photos…" : plate || cond ? "Read photos" : "Type the details in"}
        </button>
      </div>
    );
  }

  const canSave = !!form.name.trim() && (plateUnreadable || !!form.serialNumber.trim()) && (office || !!form.toolboxId);
  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold text-gray-100">Check the details</h1>
      <p className="text-sm text-gray-400">{plate || cond ? "Read from your photos - fix anything that's wrong." : "Type in what's on the tool."}</p>
      {warning && <div className="rounded-lg bg-amber-500/15 px-3 py-2 text-sm text-amber-400">{warning}</div>}
      {field("name", "What it is *", "e.g. Hammer drill")}
      <div className="grid grid-cols-2 gap-2">
        {field("brand", "Brand", "e.g. Hilti")}
        {field("model", "Model", "e.g. SF 6H-22")}
      </div>
      <div className="rounded-xl border border-edge bg-panel p-3">
        <label className="block">
          <span className="mb-1 flex items-center gap-1 text-sm text-gray-300">
            Serial number *
            {unsure.includes("serialNumber") && !plateUnreadable && <span className="rounded bg-amber-500/15 px-1 text-[11px] font-semibold text-amber-500">check this</span>}
          </span>
          <input className={input} disabled={plateUnreadable} placeholder={plateUnreadable ? "Plate not readable" : "From the rating plate"} value={plateUnreadable ? "" : form.serialNumber} onChange={set("serialNumber")} autoCapitalize="characters" />
        </label>
        <label className="mt-2 flex items-center gap-2 text-sm text-gray-300">
          <input type="checkbox" className="h-5 w-5" checked={plateUnreadable} onChange={(e) => setPlateUnreadable(e.target.checked)} />
          Plate not readable (worn, painted over or missing)
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {field("itemNo", "Item no. (Hilti)")}
        {field("manufactured", "Made", "e.g. 06/2026")}
      </div>
      <label className="block">
        <span className="mb-1 block text-sm text-gray-300">Condition</span>
        <select className={input} value={form.condition} onChange={set("condition")}>
          {["New", "Good", "Needs repair"].map((c) => <option key={c}>{c}</option>)}
        </select>
      </label>
      {field("conditionNotes", "Damage / wear", "Leave blank if none")}
      {(office || info.toolboxes.length > 1) && (
        <label className="block">
          <span className="mb-1 block text-sm text-gray-300">Goes in</span>
          <select className={input} value={form.toolboxId} onChange={set("toolboxId")}>
            {office && <option value="">The yard (no toolbox)</option>}
            {info.toolboxes.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
      )}
      {office && (
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="mb-1 block text-sm text-gray-300">Ownership</span>
            <select className={input} value={form.ownership} onChange={set("ownership")}>
              <option value="OWNED">Lobos owned</option>
              <option value="HILTI_FLEET">Hilti fleet</option>
              <option value="HIRED">Hired</option>
            </select>
          </label>
          {form.ownership === "HILTI_FLEET" ? field("fleetRef", "Fleet ref") : <div />}
        </div>
      )}
      {field("notes", "Notes", "Specs or anything else")}
      {error && <div className="rounded-lg bg-red-900/30 px-3 py-2 text-sm text-red-300">{error}</div>}
      <button className={primary} disabled={!canSave || busy} onClick={save}>
        {busy && <Loader2 size={18} className="animate-spin" />} {busy ? "Adding…" : "Add to inventory"}
      </button>
      {!canSave && <p className="text-center text-xs text-gray-500">Needs what it is, and a serial number or “Plate not readable”.</p>}
      <button className="w-full py-2 text-sm text-gray-400" onClick={() => setStep("photos")}>← Back to photos</button>
    </div>
  );
}

function CheckBox({ api, info }: { api: string; info: SiteInfo }) {
  const [boxId, setBoxId] = useState(info.toolboxes[0]?.id ?? "");
  const [photos, setPhotos] = useState<(string | null)[]>([null]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [checkId, setCheckId] = useState<string | null>(null); // the saved check - "Mark missing" names it (TT-002)
  const [done, setDone] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const box = info.toolboxes.find((b) => b.id === boxId);

  async function action(toolId: string, kind: "MINE" | "MISSING") {
    setError(null);
    try {
      const r = await post(api, { kind: "CHECK_ACTION", action: kind, toolId, toolboxId: boxId, checkId });
      setDone((d) => ({ ...d, [toolId]: r.message }));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (result && box) {
    return (
      <div className="space-y-4">
        <h1 className="text-xl font-semibold text-gray-100">{box.name}</h1>
        {error && <div className="rounded-lg bg-red-900/30 px-3 py-2 text-sm text-red-300">{error}</div>}
        <CheckResultView
          result={result}
          boxName={box.name}
          done={done}
          onSendBack={(toolId, belongsTo) => setDone((d) => ({ ...d, [toolId]: `Give it back to ${belongsTo ?? "the yard"}` }))}
          onMine={(toolId) => action(toolId, "MINE")}
          onMissing={(toolId) => action(toolId, "MISSING")}
        />
        <button className={primary} onClick={() => { setResult(null); setPhotos([null]); setDone({}); }}>Check again</button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold text-gray-100">{info.kind === "OFFICE" ? "Check a toolbox" : "Check my toolbox"}</h1>
      {info.toolboxes.length > 1 && (
        <select className={input} value={boxId} onChange={(e) => setBoxId(e.target.value)}>
          {info.toolboxes.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      )}
      <p className="text-sm text-gray-400">Lay the tools out with their LOB labels (or rating plates) facing up. 1–4 photos.</p>
      {photos.map((p, i) => (
        <PhotoPicker
          key={i}
          big
          kind="CHECK"
          uploadUrl={`${api}/photos`}
          label={`Photo ${i + 1}`}
          photoId={p}
          onChange={(id) => setPhotos((ps) => ps.map((x, j) => (j === i ? id : x)))}
        />
      ))}
      {photos.length < 4 && (
        <button className="w-full rounded-xl border border-edge px-4 py-2.5 text-sm text-gray-300" onClick={() => setPhotos((ps) => [...ps, null])}>
          + Another photo
        </button>
      )}
      {error && <div className="rounded-lg bg-red-900/30 px-3 py-2 text-sm text-red-300">{error}</div>}
      <button
        className={primary}
        disabled={busy || !photos.some(Boolean)}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const r = await post(api, { kind: "CHECK", toolboxId: boxId, photoIds: photos.filter(Boolean) });
            setResult(r.result);
            setCheckId(typeof r.checkId === "string" ? r.checkId : null);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy && <Loader2 size={18} className="animate-spin" />} {busy ? "Checking…" : "Check toolbox"}
      </button>
    </div>
  );
}
