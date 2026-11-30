"use client";
import "./studio.css";
import { useState, useEffect, useRef } from "react";
import { useAuth, SignInButton, SignUpButton, UserButton } from "@clerk/nextjs";
import OrderTools from "../components/OrderTools";
import { liveQuery } from "dexie";
import { QRCodeSVG } from "qrcode.react";
import { getAccountDatabase, type Fitting, type StoredOrder } from "../lib/accountDatabase";

import {
  Scissors, Mic, Plus, Search, Clock, CheckCircle2,
  ClipboardList, CalendarDays, ArrowUpRight, Sparkles,
  Shirt, Languages, ShieldCheck, Volume2, Menu, X,
  ChevronRight, Ruler, Headphones, PackageCheck
} from "lucide-react";

type Order = {
  id: number;
  customer: string;
  garment: string;
  detail: string;
  date: string;
  status: "Pending" | "Completed";
  extras?: OrderExtras;
};

type VoiceLanguage = "en-IN" | "mr-IN" | "hi-IN";
type PhotoPin = { x: number; y: number; note: string };
type OrderExtras = { total: string; advance: string; garments: string[]; photo: string; pins: PhotoPin[] };
const blankExtras = (): OrderExtras => ({total: "", advance: "", garments: [], photo: "", pins: []});
const rupees = (value: number) => new Intl.NumberFormat("en-IN", {style:"currency", currency:"INR"}).format(value);
const localized = (lang: VoiceLanguage, en: string, mr: string, hi: string) => lang === "mr-IN" ? mr : lang === "hi-IN" ? hi : en;
function spokenDate(value: string, lang: VoiceLanguage) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const [y,m,d] = value.split("-").map(Number);
  return new Date(y,m-1,d).toLocaleDateString(lang, {weekday:"long", day:"numeric", month:"long", year:"numeric"});
}
function orderPrompt(draft: { customer: string; garment: string; detail: string; date: string }, lang: VoiceLanguage) {
  const date = spokenDate(draft.date,lang);
  return localized(lang,
    `Please confirm your order. Customer name: ${draft.customer}. Garment: ${draft.garment}. Alteration: ${draft.detail || "Not specified"}. Pickup: ${date}. Say yes to save, no to edit, or speak a correction.`,
    `कृपया ऑर्डर तपासा. ग्राहक: ${draft.customer}. कपडे: ${draft.garment}. बदल: ${draft.detail || "नमूद नाही"}. पिकअप: ${date}. सेव करण्यासाठी हो म्हणा, बदलासाठी नाही म्हणा किंवा दुरुस्ती सांगा.`,
    `कृपया ऑर्डर की पुष्टि करें। ग्राहक: ${draft.customer}। कपड़े: ${draft.garment}। बदलाव: ${draft.detail || "नहीं बताया"}। पिकअप: ${date}। सेव करने के लिए हाँ बोलें, बदलने के लिए नहीं बोलें या सुधार बताएं।`);
}
const photos = {
  hero: "https://i.pinimg.com/736x/32/f6/63/32f6632a7c3f540a13df51e681c2bef6.jpg",
  sewing: "https://i.pinimg.com/1200x/4b/3e/fa/4b3efa20687b0d3f963574722b8573b9.jpg",
  fabric: "https://i.pinimg.com/736x/a8/4a/25/a84a252c50c0369e9350086a1d2b2d5f.jpg",
  fashion: "https://images.unsplash.com/photo-1598033129183-c4f50c736f10?w=900",
  clothes: "https://i.pinimg.com/1200x/18/c3/7f/18c37f3ed9f39affb0fb3e4dd9160f06.jpg",
};

type MeasurementQuery = { customer: string } | { orderId: number };
const measurementLabels = {
  sleeve: "Sleeve length", chest: "Chest circumference",
  waist: "Waist circumference", length: "Garment length",
} as const;
const measurementFields = Object.keys(measurementLabels) as (keyof typeof measurementLabels)[];

function measurementCustomerKey(value: string): string {
  return value.trim().replace(/\s+/gu, " ").toLowerCase();
}

function parseMeasurementQuery(raw: string): MeasurementQuery | null {
  const text = raw.normalize("NFC").replace(/[०-९]/g, d => String(d.charCodeAt(0) - 0x966))
    .trim().replace(/[.!?।]+$/u, "").trim().replace(/\s+/gu, " ");
  const ref = "(?:order|ऑर्डर)\\s*(?:(?:number|no\\.?|नंबर|क्रमांक)\\s*)?#?\\s*(\\d+)";
  const prefix = "(?:(?:show|read|find|get|tell me) (?:the )?(?:latest |last |previous )?)?(?:measurements?|fittings?) (?:for|of) ";
  const byOrder = new RegExp(`^${prefix}${ref}$`, "iu").exec(text)
    || new RegExp(`^${ref} (?:चे माप दाखवा|का माप बताओ|की नाप बताओ|के माप दिखाओ)$`, "iu").exec(text);
  if (byOrder) {
    const orderId = Number(byOrder[1]);
    return Number.isSafeInteger(orderId) && orderId > 0 ? { orderId } : null;
  }
  const name = new RegExp(`^${prefix}(.+)$`, "iu").exec(text)
    || /^(?:show|read|find|get) (.+?)(?:['’]s) (?:latest |last |previous )?(?:measurements?|fittings?)$/iu.exec(text)
    || /^(.+?)(?:\s*(?:चे|ची|चा)|\s+(?:के|की|का))\s+(?:माप|नाप|मोजमाप|मेजरमेंट)(?:\s+(?:दाखवा|सांगा|बताओ|दिखाओ|बता दो))?$/iu.exec(text);
  if (!name) return null;
  const customer = name[1].trim();
  // A malformed order-ID request must not silently become a customer search.
  if (!customer || /^(?:order|ऑर्डर)(?:\s|$)/iu.test(customer)) return null;
  return { customer };
}

function latestFitting(records: Fitting[]): Fitting | undefined {
  return [...records].sort((a, b) => b.recorded - a.recorded || (b.id ?? 0) - (a.id ?? 0))[0];
}

function describeMeasurement(fit: Fitting, lang: VoiceLanguage = "en-IN"): string {
  const unit = fit.unit === "in" ? localized(lang,"inches","इंच","इंच") : localized(lang,"centimetres","सेंटीमीटर","सेंटीमीटर");
  const names = {sleeve: localized(lang,"Sleeve length","बाहीची लांबी","बाजू की लंबाई"), chest: localized(lang,"Chest circumference","छाती","छाती"), waist: localized(lang,"Waist circumference","कंबर","कमर"), length: localized(lang,"Garment length","कपड्याची लांबी","कपड़े की लंबाई")};
  return measurementFields.filter(key => fit.values[key]?.trim()).map(key => `${names[key]}: ${fit.values[key]} ${unit}`).join(". ");
}

// Explicit order IDs prevent ambiguous customer-name matches.
function parseStatusCommand(raw: string): { id: number; status: Order["status"] } | null {
  const text = raw.normalize("NFC").replace(/[०-९]/g, d => String(d.charCodeAt(0) - 0x966))
    .trim().replace(/[.!?।]+$/u, "").trim().toLowerCase();
  const ref = "(?:order|ऑर्डर)\\s*(?:(?:number|no\\.?|नंबर|क्रमांक)\\s*)?#?\\s*(\\d+)";
  const patterns: [RegExp, Order["status"]][] = [
    [new RegExp(`^(?:complete|mark) ${ref}(?: (?:as )?(?:complete|completed|done))?$`, "u"), "Completed"],
    [new RegExp(`^(?:reopen|mark) ${ref} (?:as )?pending$`, "u"), "Pending"],
    [new RegExp(`^reopen ${ref}$`, "u"), "Pending"],
    [new RegExp(`^${ref} (?:complete|completed|पूर्ण करा|पूर्ण झाला|कम्प्लीट करा|कंप्लीट करा|पूरा करो|पूरा कर दो|कंप्लीट कर दो)$`, "u"), "Completed"],
    [new RegExp(`^${ref} (?:pending|पेंडिंग करा|पेंडिंग कर दो)$`, "u"), "Pending"],
  ];
  // "Mark order N" alone is not an instruction to complete it.
  if (new RegExp(`^mark ${ref}$`, "u").test(text)) return null;
  for (const [pattern, status] of patterns) {
    const match = pattern.exec(text);
    if (match) {
      const id = Number(match[1]);
      return Number.isSafeInteger(id) && id > 0 ? { id, status } : null;
    }
  }
  return null;
}

// Dates are stored as local calendar dates, not UTC timestamps.
const pickupDayPattern = "(?:next\\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|सोमवार|मंगळवार|मंगलवार|बुधवार|गुरुवार|गुरूवार|शुक्रवार|शनिवार|रविवार|आज|उद्या|कल)";
const pickupDatePattern = `(?:${pickupDayPattern}(?:ी|ला|को)?|[0-9०-९]{4}-[0-9०-९]{2}-[0-9०-९]{2}|[0-9०-९]{1,2}[/-][0-9०-९]{1,2}(?:[/-][0-9०-९]{2,4})?)`;

function normalizePickupDate(raw: string, now = new Date()): string | null {
  let value = raw.normalize("NFC").replace(/[०-९]/g, d => String(d.charCodeAt(0) - 0x966))
    .trim().toLowerCase().replace(/[.!?।]+$/u, "").trim()
    .replace(/^(?:on|for)\s+/u, "").replace(/\s+(?:को|ला)$/u, "");
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  const valid = (y: number, m: number, d: number) => {
    if (y < 1000 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const candidate = new Date(y, m-1, d, 12);
    return candidate.getFullYear() === y && candidate.getMonth() === m-1 && candidate.getDate() === d ? candidate : null;
  };
  const exact = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (exact) {
    const d = valid(Number(exact[1]), Number(exact[2]), Number(exact[3]));
    return d ? iso(d) : null;
  }
  const numeric = /^(\d{1,2})([/-])(\d{1,2})(?:\2(\d{2}|\d{4}))?$/.exec(value);
  if (numeric) {
    const day = Number(numeric[1]), month = Number(numeric[3]);
    if (numeric[4]) {
      const year = Number(numeric[4]) + (numeric[4].length === 2 ? 2000 : 0);
      const d = valid(year, month, day);
      return d ? iso(d) : null;
    }
    // A date without a year means its next valid occurrence, including today.
    for (let year = today.getFullYear(); year <= today.getFullYear()+8; year++) {
      const d = valid(year, month, day);
      if (d && d >= today) return iso(d);
    }
    return null;
  }
  if (["today", "आज"].includes(value)) return iso(today);
  if (["tomorrow", "उद्या", "कल"].includes(value)) {
    today.setDate(today.getDate()+1);
    return iso(today);
  }
  const next = value.startsWith("next ");
  if (next) value = value.slice(5).trim();
  value = value.replace(/(वार)(?:ी|ला|को)$/u, "$1");
  const days = [
    ["sunday", "रविवार"], ["monday", "सोमवार"], ["tuesday", "मंगळवार", "मंगलवार"],
    ["wednesday", "बुधवार"], ["thursday", "गुरुवार", "गुरूवार"], ["friday", "शुक्रवार"], ["saturday", "शनिवार"],
  ];
  const index = days.findIndex(names => names.includes(value));
  if (index < 0) return null;
  let offset = (index - today.getDay() + 7) % 7;
  if (next && offset === 0) offset = 7;
  today.setDate(today.getDate()+offset);
  return iso(today);
}

function formatPickupDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !normalizePickupDate(value)) return value;
  const [year, month, day] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date(year, month-1, day, 12));
}

// Local multilingual parser. Preserve the original wording of names and alterations.
function extractVoiceOrder(text: string): { customer: string; garment: string; detail: string; date: string } {
  const clean = (s: string) => s.trim().replace(/^[\s,;:।.!?–—-]+|[\s,;:।.!?–—-]+$/gu, "");
  let body = clean(text.normalize("NFC").replace(/\s+/gu, " "));
  const result = { customer: "", garment: "", detail: "", date: "" };
  const dateValue = pickupDatePattern;
  const pickup = "(?:pick[\\s-]*up|delivery|पिकअप|डिलीवरी|डिलिव्हरी|डिलिवरी|पिक अप)";
  // Match either "pickup Friday" or "शुक्रवारी पिकअप" / "शुक्रवार को देना है".
  const pickupAfter = new RegExp(`(?:^|[\\s,;।])${pickup}\\s*[:–—-]?\\s*(?:on\\s+)?(${dateValue})(?:\\s+(?:को|ला|है|आहे))?$`, "iu");
  const pickupBefore = new RegExp(`(?:^|[\\s,;।])(?:on\\s+)?(${dateValue})(?:\\s+(?:को|ला))?\\s+(?:${pickup}(?:\\s+(?:है|आहे))?|देना(?:\\s+है)?|द्यायच[ंे](?:\\s+आहे)?|द्यायचा(?:\\s+आहे)?|ready)${"$"}`, "iu");
  const bareDate = new RegExp(`(?:^|[,;।]\\s*)(${dateValue})$`, "iu");
  const dateMatch = pickupAfter.exec(body) || pickupBefore.exec(body) || bareDate.exec(body);
  if (dateMatch) {
    result.date = normalizePickupDate(clean(dateMatch[1])) || clean(dateMatch[1]);
    body = clean(body.slice(0, dateMatch.index));
  }
  const colors = "(?:light\\s+|dark\\s+)?(?:white|black|blue|pink|red|green|yellow|brown|grey|gray|purple|orange|cream|navy|गुलाबी|निळा|निळी|नीला|नीली|सफेद|सफ़ेद|पांढरा|पांढरी|काळा|काळी|काला|काली|लाल|हरा|हरी|हिरवा|हिरवी|पीला|पीली|पिवळा|पिवळी)";
  const garments = "(?:salwar suit|formal shirt|t[ -]?shirt|skirt|top|kurta|kurti|shirt|blouse|dress|trousers|pants|saree|sari|suit|jeans|सलवार सूट|साड़ी|साड़ी|साडी|ब्लाउज|ब्लाऊज|ब्लाउज़|कुर्ता|कुर्ती|शर्ट|टी[ -]?शर्ट|पैंट|पँट|पॅंट|पॅन्ट|स्कर्ट|टॉप|ड्रेस|सूट|जीन्स)";
  const garmentPattern = new RegExp(`(?:^|[\\s,;।:])((?:${colors}\\s+)?${garments})(?=$|[\\s,;।:])`, "iu");
  const garmentMatch = garmentPattern.exec(body);
  if (!garmentMatch) {
    // A labeled or comma-separated order may use a garment outside our vocabulary.
    const parts = body.split(/\s*[,;।]\s*/u).map(clean).filter(Boolean);
    if (parts.length >= 3) {
      result.customer = parts[0].replace(/^(?:customer(?: name)?|name|ग्राहक|नाव|नाम)\s*[: -]\s*/iu, "");
      result.garment = parts[1].replace(/^(?:garment|कपड़ा|कपडे)\s*[: -]\s*/iu, "");
      result.detail = parts.slice(2).join(", ");
    }
    return result;
  }
  result.garment = clean(garmentMatch[1]);
  let name = clean(body.slice(0, garmentMatch.index));
  name = name.replace(/^(?:new order for|order for|customer(?: name)?|name|ग्राहक(?:ाचे नाव)?|नाव|नाम)\s*[: -]?\s+/iu, "");
  name = name.replace(/(?:['’]s|\s+(?:के लिए|का|की|के|साठी|यांचा|यांची|यांचे)|(?:चा|ची|चे|च्या))$/iu, "");
  result.customer = clean(name);
  let detail = clean(body.slice(garmentMatch.index + garmentMatch[0].length));
  detail = detail.replace(/^(?:alteration(?: details)?|alterations|needs?|requires?|अल्टरेशन|बदल)\s*[: -]?\s+/iu, "");
  detail = detail.replace(/^(?:में|का|की|के|ला|मध्ये)\s+/u, "");
  result.detail = clean(detail);
  return result;
}

type VoiceCorrection = { field: "customer" | "garment" | "alteration" | "pickup"; value: string };

function parseVoiceCorrection(text: string): VoiceCorrection | null {
  const command = text.normalize("NFC").replace(/\s+/gu, " ")
    .replace(/^[\s,;:।.!?]+|[\s,;:।.!?]+$/gu, "");
  const aliases: Record<VoiceCorrection["field"], string[]> = {
    customer: ["customer name", "customer", "name", "ग्राहकाचे नाव", "ग्राहकाचं नाव", "ग्राहक का नाम", "ग्राहक", "कस्टमर नेम", "कस्टमर", "नाव", "नाम"],
    garment: ["garment name", "garment", "clothes", "कपड्याचे नाव", "कपड़े का नाम", "कपड्याचा प्रकार", "गारमेंट", "कपड़ा", "कपडे", "कपड़े", "कपड्याचा"],
    alteration: ["alteration details", "alteration", "alterations", "अल्टरेशन", "ऑल्टरेशन", "अल्टरेशन्स", "फिटिंग", "बदल", "दुरुस्ती"],
    pickup: ["pickup date", "pickup day", "pick up", "pickup", "delivery date", "delivery", "पिकअपची तारीख", "पिकअप का दिन", "पिकअप की तारीख", "पिकअप तारीख", "पिकअप", "पिक अप", "डिलिव्हरी", "डिलीवरी", "डिलिवरी", "देण्याची तारीख"],
  };
  const lookup = new Map<string, VoiceCorrection["field"]>();
  for (const field of Object.keys(aliases) as VoiceCorrection["field"][]) {
    for (const alias of aliases[field]) lookup.set(alias.toLowerCase(), field);
  }
  const names = [...lookup.keys()].sort((a,b) => b.length-a.length).join("|");
  const action = "(?:change|update|set|correct|बदला|बदलून|बदलो|बदल दो|बदलें|करा|करो|कर दो|कीजिए)";
  const prefix = `(?:(?:please|कृपया)\\s+)?(?:${action}\\s+)?`;
  const sep = "(?:\\s*[:=–—-]\\s*|\\s+)";
  const connector = "(?:(?:to|is|as|को|ला)\\s+)?";
  const match = new RegExp(`^${prefix}(${names})${sep}${connector}(.+)$`, "iu").exec(command);
  if (!match) return null;
  const field = lookup.get(match[1].toLowerCase());
  if (!field) return null;
  let value = match[2].trim()
    .replace(/^(?:change|update|set)\s+to\s+/iu, "")
    .replace(/\s+(?:को\s+)?(?:कर\s+दो|कर\s+दें|कर\s+दीजिए|करना\s+है|करो|कीजिए|करा|बदला|बदल\s+दो|बदलें|ठेवा|ठेवावे|रखो|रख\s+दो|please)$/iu, "")
    .trim();
  // Don't use a bare command or compound field change as a value.
  if (!value || /^(?:to|is|as|change|update|set|करा|करो|कर दो|बदला|बदल दो|को|ला)$/iu.test(value)) return null;
  if (new RegExp(`(?:,|;|\\s+(?:and|और|आणि)\\s+)\\s*(?:${action}\\s+)?(?:${names})${sep}`, "iu").test(value)) return null;
  if (field === "pickup") {
    value = value.replace(/^(?:on|for)\s+/iu, "").replace(/\s+(?:को|ला)$/u, "").trim();
    if (!normalizePickupDate(value)) return null;
  }
  return { field, value };
}

export default function Home() {
  const { isLoaded, isSignedIn, userId } = useAuth();

  if (!isLoaded) {
    return (
      <main className="nb-loading grid min-h-screen place-items-center bg-[#f8f7f2] px-5 text-[#173f35]" aria-live="polite">
        <p>Loading Naap Bol…</p>
      </main>
    );
  }

  if (!isSignedIn || !userId) {
    return (
      <main className="nb-auth min-h-screen">
        <aside className="nb-auth-story">
          <div className="nb-auth-brand"><Scissors size={26}/> <span>Naap Bol.</span></div>
          <div className="nb-auth-copy"><p className="nb-kicker">THE DIGITAL ATELIER · 01</p><h2>Made for hands<br/>that <em>make.</em></h2><p>Every fitting, every promise, every detail. A little more time for your craft.</p></div>
          <div className="nb-auth-art"><StudioMotif /></div>
          <div className="nb-auth-foot"><span>VOICE FIRST</span><span>MARATHI / HINDI / ENGLISH</span></div>
        </aside>
        <div className="nb-auth-form"><section className="nb-auth-card">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#173f35] text-[#e6d4a8]">
            <Scissors size={30} aria-hidden="true" />
          </div>
          <p className="mt-5 text-xs font-bold tracking-[3px] text-[#a17d40]">SMART TAILORING ASSISTANT</p>
          <h1 className="mt-3 text-4xl font-bold">Naap Bol<span className="text-[#c6a15b]">.</span></h1>
          <p className="mt-2 text-sm text-gray-500">Speak. Save. Sew.</p>
          <h2 className="mt-8 text-2xl font-bold">Welcome to Naap Bol</h2>
          <p className="mt-3 text-sm leading-6 text-gray-600">Sign in to manage your tailoring orders and use your voice assistant.</p>
          <div className="mt-7 grid gap-3">
            <SignInButton mode="modal">
              <button type="button" className="rounded-full bg-[#173f35] px-6 py-4 font-semibold text-white transition hover:bg-[#245b4a]">Sign in</button>
            </SignInButton>
            <SignUpButton mode="modal">
              <button type="button" className="rounded-full border border-[#c6a15b] px-6 py-4 font-semibold text-[#173f35] transition hover:bg-[#f0e8d7]">Create account</button>
            </SignUpButton>
          </div>
          <p className="mt-6 text-xs text-gray-500">Authentication powered by Clerk</p>
        </section></div>
      </main>
    );
  }

  return <TailoringApp key={userId} userId={userId} />;
}

function TailoringApp({ userId }: { userId: string }) {
  const db = getAccountDatabase(userId);
  const [voiceLanguage, setVoiceLanguage] = useState<VoiceLanguage>("en-IN");
  const [orders, setOrders] = useState<Order[]>([]);
  const [orderStorageError, setOrderStorageError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [measurementResult, setMeasurementResult] = useState<{ customer: string; fit: Fitting } | null>(null);
  const [measurementMessage, setMeasurementMessage] = useState("");
  const [updatingStatus, setUpdatingStatus] = useState<number | null>(null);
  const statusBusy = useRef(false);

  useEffect(() => {
    const sub = liveQuery(() => db.orders.orderBy("id").reverse().toArray())
      .subscribe({
        next: (rows) => {
          setOrders(rows.filter((row): row is Order => typeof row.id === "number"));
          setOrderStorageError("");
        },
        error: () => setOrderStorageError("Could not load your local orders."),
      });
    return () => sub.unsubscribe();
  }, [db]);

  const [search, setSearch] = useState("");
  const [listening, setListening] = useState(false);
  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const [reviewListening, setReviewListening] = useState(false);
  const phase = useRef<"idle" | "starting" | "recording" | "processing" | "speaking" | "saving">("idle");
  const reviewTimer = useRef<number | null>(null);
  const activeStream = useRef<MediaStream | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (reviewTimer.current !== null) window.clearTimeout(reviewTimer.current);
      if (mediaRecorder.current) {
        mediaRecorder.current.onstop = null;
        if (mediaRecorder.current.state !== "inactive") mediaRecorder.current.stop();
      }
      activeStream.current?.getTracks().forEach(track => track.stop());
      window.speechSynthesis?.cancel();
      phase.current = "idle";
    };
  }, []);
const audioChunks = useRef<Blob[]>([]);

const [transcript, setTranscript] = useState("");
const [loading, setLoading] = useState(false);
const [voiceError, setVoiceError] = useState("");
const [customerName, setCustomerName] = useState("");
const [garmentName, setGarmentName] = useState("");
const [alteration, setAlteration] = useState("");
const [pickupDate, setPickupDate] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const totals = orders.reduce((acc, order) => {
    const total = Number(order.extras?.total || 0);
    const advance = Number(order.extras?.advance || 0);
    return {total:acc.total + total, paid:acc.paid + advance, due:acc.due + Math.max(0,total-advance)};
  }, {total:0, paid:0, due:0});

  const pending = orders.filter((o) => o.status === "Pending").length;
  const completed = orders.filter((o) => o.status === "Completed").length;

  function pendingForDay(day: string) {
    const target = normalizePickupDate(day);
    return target ? orders.filter(order => order.status === "Pending" && order.date === target) : [];
  }

  async function editPickupDate(order: Order) {
    const input = prompt("Set pickup date (DD/MM/YYYY, today or Friday):", order.date);
    if (input === null) return;
    const date = normalizePickupDate(input);
    if (!date) { setOrderStorageError("Invalid pickup date."); return; }
    try {
      await db.orders.update(order.id, { date });
      setOrderStorageError("");
    } catch { setOrderStorageError("Could not update pickup date."); }
  }

  async function updateOrderStatus(id: number, status: Order["status"], fromVoice = false) {
    if (statusBusy.current) return;
    statusBusy.current = true;
    setUpdatingStatus(id);
    setOrderStorageError("");
    setStatusMessage("");
    try {
      const message = await db.transaction("rw", db.orders, async () => {
        const order = await db.orders.get(id);
        if (!order) throw new Error(`Order #${id} was not found in your account.`);
        if (order.status === status) return `Order #${id} is already ${status.toLowerCase()}.`;
        await db.orders.update(id, { status });
        return `Order #${id} for ${order.customer} marked as ${status.toLowerCase()}.`;
      });
      if (!mounted.current) return;
      setStatusMessage(message);
      if (fromVoice) {
        setSearch(`id: ${id}`);
        setVoiceError(message);
        if ("speechSynthesis" in window) {
          const speech = new SpeechSynthesisUtterance(localized(voiceLanguage,message,
            `ऑर्डर क्रमांक ${id} ${status === "Completed" ? "पूर्ण" : "प्रलंबित"} म्हणून नोंदवली आहे.`,
            `ऑर्डर नंबर ${id} ${status === "Completed" ? "पूरा" : "बाकी"} के रूप में दर्ज है।`));
          speech.lang = voiceLanguage;
          window.speechSynthesis.speak(speech);
        }
        document.getElementById("orders")?.scrollIntoView({ behavior: "smooth" });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to update order status.";
      if (mounted.current) {
        setOrderStorageError(message);
        if (fromVoice) setVoiceError(message);
      }
    } finally {
      statusBusy.current = false;
      if (mounted.current) setUpdatingStatus(null);
    }
  }

  function speakMeasurementResponse(message: string) {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const speech = new SpeechSynthesisUtterance(message);
    speech.lang = voiceLanguage;
    speech.rate = 0.9;
    window.speechSynthesis.speak(speech);
  }

  async function lookupMeasurements(query: MeasurementQuery) {
    setMeasurementResult(null);
    setMeasurementMessage("");
    try {
      let records: Fitting[];
      let customer: string;
      if ("orderId" in query) {
        const order = await db.orders.get(query.orderId);
        if (!order) throw new Error(`Order #${query.orderId} was not found in your account.`);
        customer = order.customer;
        records = await db.fittings.where("orderId").equals(query.orderId).toArray();
      } else {
        customer = query.customer;
        records = await db.fittings.where("customerKey").equals(measurementCustomerKey(customer)).toArray();
      }
      const fit = latestFitting(records);
      if (!mounted.current) return;
      if (!fit) {
        const message = `No saved measurements found for ${customer}. Save a fitting in the Measurement Book first, or check the exact name or order number.`;
        setMeasurementMessage(message);
        speakMeasurementResponse(localized(voiceLanguage,message, `${customer} यांचे माप सापडले नाही.`, `${customer} की नाप नहीं मिली।`));
        return;
      }
      const savedOrder = await db.orders.get(fit.orderId);
      if (!mounted.current) return;
      customer = savedOrder?.customer ?? customer;
      setMeasurementResult({ customer, fit });
      setSearch(`id: ${fit.orderId}`);
      const description = describeMeasurement(fit, voiceLanguage);
      speakMeasurementResponse(localized(voiceLanguage,
        `Latest saved fitting for ${customer}, ${fit.garment}, order number ${fit.orderId}. ${description}. Please check the customer and garment.`,
        `${customer}, ${fit.garment}, ऑर्डर क्रमांक ${fit.orderId} यांचे शेवटचे माप. ${description}. ग्राहक आणि कपडे तपासा.`,
        `${customer}, ${fit.garment}, ऑर्डर नंबर ${fit.orderId} की पिछली नाप। ${description}। ग्राहक और कपड़े जांच लें।`));
    } catch (error) {
      if (!mounted.current) return;
      setMeasurementMessage(error instanceof Error ? error.message : "Could not load measurements.");
    }
  }

  const query = search.trim().toLowerCase();
  const filteredOrders = query.startsWith("due:")
    ? pendingForDay(query.slice(4))
    : query === "status: pending" ? orders.filter(order => order.status === "Pending")
    : query === "status: completed" ? orders.filter(order => order.status === "Completed")
    : query.startsWith("id:") ? orders.filter(order => order.id === Number(query.slice(3).trim()))
    : orders.filter(order =>
        [order.customer, order.garment, order.id, ...(order.extras?.garments ?? [])].join(" ").toLowerCase().includes(query)
      );

async function addOrder() {
  const customer = prompt("Enter customer name:");
  if (!customer || !customer.trim()) return;

  const garment = prompt("Enter garment name:");
  if (!garment || !garment.trim()) return;

  const detail = prompt("Enter alteration details:");
  if (detail === null) return;

  const date = prompt("Enter pickup date (tomorrow, Friday or DD/MM/YYYY):");
  if (!date || !date.trim()) return;
  const normalizedDate = normalizePickupDate(date);
  if (!normalizedDate) {
    setOrderStorageError("Invalid pickup date. Please use a valid calendar date.");
    return;
  }

  const newOrder = {
    customer: customer.trim(),
    garment: garment.trim(),
    detail: detail.trim(),
    date: normalizedDate,
    status: "Pending" as const,
  };

  try {
    await db.orders.add(newOrder);
    setSearch("");
    setOrderStorageError("");
  } catch {
    setOrderStorageError("Unable to save the order. Please try again.");
    return;
  }

  document.getElementById("orders")?.scrollIntoView({
    behavior: "smooth",
  });
}
type Draft = { customer: string; garment: string; detail: string; date: string };

function currentDraft(): Draft {
  return { customer: customerName, garment: garmentName, detail: alteration, date: pickupDate };
}

function speakOrderDetails(draft: Draft) {
  if (!("speechSynthesis" in window)) {
    setVoiceError("Voice playback is unavailable. Use the review buttons below.");
    return;
  }
  if (!draft.customer.trim() || !draft.garment.trim() || !draft.date.trim()) {
    setVoiceError("Please complete the missing order details.");
    return;
  }
  const normalizedDate = normalizePickupDate(draft.date);
  if (!normalizedDate) {
    setVoiceError("Enter a valid pickup date before confirming.");
    return;
  }
  draft = { ...draft, date: normalizedDate };
  setPickupDate(normalizedDate);
  window.speechSynthesis.cancel();
  phase.current = "speaking";
  setSpeaking(true);
  setVoiceError("");
  const speech = new SpeechSynthesisUtterance(orderPrompt(draft, voiceLanguage));
  speech.lang = voiceLanguage;
  speech.rate = 0.9;
  speech.onend = () => {
    if (!mounted.current || phase.current !== "speaking") return;
    phase.current = "idle";
    setSpeaking(false);
    void startVoiceRecording("review", draft, true);
  };
  speech.onerror = () => {
    if (!mounted.current || phase.current !== "speaking") return;
    phase.current = "idle";
    setSpeaking(false);
    setVoiceError("Could not read the order aloud. Please use the review buttons.");
  };
  window.speechSynthesis.speak(speech);
}

function readOrderAloud() {
  if (phase.current === "idle") speakOrderDetails(currentDraft());
}

async function saveVoiceOrder(draft: Draft = currentDraft()) {
  if (phase.current !== "idle" && phase.current !== "processing") return;
  if (!draft.customer.trim() || !draft.garment.trim() || !draft.date.trim()) {
    setVoiceError("Please enter customer name, garment and pickup day.");
    return;
  }
  const normalizedDate = normalizePickupDate(draft.date);
  if (!normalizedDate) {
    setVoiceError("Enter a valid pickup date, such as tomorrow or DD/MM/YYYY.");
    return;
  }
  const previousPhase = phase.current;
  phase.current = "saving";
  setSavingOrder(true);
  try {
    const newOrder = {
      customer: draft.customer.trim(),
      garment: draft.garment.trim(),
      detail: draft.detail.trim(),
      date: normalizedDate,
      status: "Pending" as const,
    };
    await db.orders.add(newOrder);
    setSearch("");
    setOrderStorageError("");
    setCustomerName("");
    setGarmentName("");
    setAlteration("");
    setPickupDate("");
    setTranscript("");
    window.speechSynthesis?.cancel();
    setVoiceError("Order saved successfully!");
    document.getElementById("orders")?.scrollIntoView({ behavior: "smooth" });
  } catch (error) {
    console.error("Save order error:", error);
    setVoiceError("Unable to save order. Please try again.");
  } finally {
    phase.current = previousPhase;
    setSavingOrder(false);
  }
}

function stopVoiceRecording() {
  if (phase.current !== "recording") return;
  if (reviewTimer.current !== null) {
    window.clearTimeout(reviewTimer.current);
    reviewTimer.current = null;
  }
  const recorder = mediaRecorder.current;
  if (recorder && recorder.state !== "inactive") {
    phase.current = "processing";
    setListening(false);
    setReviewListening(false);
    setLoading(true);
    recorder.stop();
  }
}

function cancelVoiceReview() {
  if (phase.current === "speaking") {
    phase.current = "idle";
    window.speechSynthesis.cancel();
    setSpeaking(false);
  } else if (phase.current === "recording") {
    if (reviewTimer.current !== null) window.clearTimeout(reviewTimer.current);
    reviewTimer.current = null;
    const recorder = mediaRecorder.current;
    if (recorder) {
      recorder.onstop = null;
      if (recorder.state !== "inactive") recorder.stop();
    }
    activeStream.current?.getTracks().forEach(track => track.stop());
    activeStream.current = null;
    phase.current = "idle";
    setListening(false);
    setReviewListening(false);
  }
  setVoiceError("Voice review cancelled. You can edit or save manually.");
}

function handleVoiceRecording() {
  if (phase.current === "recording") stopVoiceRecording();
  else if (phase.current === "idle") void startVoiceRecording("order");
}

async function startVoiceRecording(
  mode: "order" | "review",
  draft: Draft = currentDraft(),
  automatic = false
) {
  if (phase.current !== "idle") return;
  phase.current = "starting";
  window.speechSynthesis?.cancel();
  setStarting(true);
  setVoiceError("");
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!mounted.current) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    activeStream.current = stream;
    if (mode === "order") {
      setTranscript("");
      setMeasurementResult(null);
      setMeasurementMessage("");
    }
    const recorder = new MediaRecorder(stream);

    mediaRecorder.current = recorder;
    audioChunks.current = [];

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        audioChunks.current.push(event.data);
      }
    };

    recorder.onstop = async () => {
      stream.getTracks().forEach((track) => track.stop());
      activeStream.current = null;
      if (reviewTimer.current !== null) window.clearTimeout(reviewTimer.current);
      reviewTimer.current = null;
      setListening(false);
      setReviewListening(false);
      phase.current = "processing";

      const audioBlob = new Blob(audioChunks.current, {
  type: "audio/webm",
});

      const formData = new FormData();

      formData.append("file", audioBlob, "recording.webm");

      setLoading(true);

      try {
        const response = await fetch("/api/transcribe", {
          method: "POST",
          body: formData,
        });

        const result = await response.json();

        if (!response.ok) {
          throw new Error(
            typeof result.error === "string"
              ? result.error
              : JSON.stringify(result.error)
          );
        }

        const text = (result.transcript || result.text || "").trim();

if (!text) {
  throw new Error("No speech was detected. Please record again.");
}
if (mode === "review") {
  const command = text.trim().replace(/[.!?।]+$/u, "").trim();

  if (/^(?:yes|yes please|yes save|yes save order|yes that's correct|yes that’s correct|correct|confirm|save order|save the order|save karo|सेव करो|सेव्ह करा|हाँ|हां|हो|बरोबर|हो बरोबर|हो सेव करा|हो सेव्ह करा|होय|हाँ सही है|हां सही है|सही है|सेव कर दो|ऑर्डर सेव करा|ऑर्डर सेव्ह करा|ऑर्डर सेव करो)$/iu.test(command)) {
    await saveVoiceOrder(draft);
    return;
  }
  if (/^(?:no|no thanks|no edit|edit|cancel|नहीं|नही|नाही|नको|नाही बदल करा|नहीं बदल दो|गलत है|चुकीचे आहे)$/iu.test(command)) {
    setVoiceError("Order not saved. Edit the details or speak a correction.");
    return;
  }

  const correction = parseVoiceCorrection(command);

  if (!correction) {
    setVoiceError(
      `Heard “${text}”. Try “Pickup Wednesday”, “पिकअप शनिवार करा”, “नाम तन्वी कर दो”, or “Save order”. Change one field at a time.`
    );
    return;
  }

  const { field, value } = correction;

  const corrected = { ...draft };
  switch (field) {
    case "customer":
      setCustomerName(value);
      corrected.customer = value;
      break;
    case "garment":
      setGarmentName(value);
      corrected.garment = value;
      break;
    case "alteration":
      setAlteration(value);
      corrected.detail = value;
      break;
    case "pickup":
      setPickupDate(normalizePickupDate(value) || value);
      corrected.date = normalizePickupDate(value) || value;
      break;
  }

  speakOrderDetails(corrected);
  return;
}

if (!mounted.current) return;
const measurementQuery = parseMeasurementQuery(text);
if (measurementQuery) {
  await lookupMeasurements(measurementQuery);
  return;
}
const statusCommand = parseStatusCommand(text);
if (statusCommand) {
  await updateOrderStatus(statusCommand.id, statusCommand.status, true);
  return;
}
const question = text.trim().replace(/[.!?।]+$/u, "");
const dayQuestion = new RegExp(`^(?:what(?:['’]s| is) due (?:on )?|show (?:pending )?orders for |show (?:pending )?orders due )(${pickupDatePattern})$`, "iu").exec(question)
  || new RegExp(`^(${pickupDatePattern})(?:\\s+(?:को|के लिए|साठी))?\\s+(?:कौन से ऑर्डर हैं|कौन से ऑर्डर बाकी हैं|कितने ऑर्डर हैं|कोणते ऑर्डर आहेत|किती ऑर्डर आहेत|ऑर्डर दाखवा)$`, "iu").exec(question);
if (dayQuestion) {
  const day = normalizePickupDate(dayQuestion[1]);
  if (!day) {
    setVoiceError("That pickup date is invalid. Please try again.");
    return;
  }
  const matches = pendingForDay(day);
  setSearch("due: " + day);
  const summary = matches.length
    ? "Due on " + formatPickupDate(day) + ": " + matches.map(order =>
        "Order " + order.id + ", " + order.garment + " for " + order.customer
      ).join(". ")
    : "No pending orders for " + formatPickupDate(day) + ".";
  if ("speechSynthesis" in window) {
    const names = matches.map(order => `${order.id}, ${order.garment}, ${order.customer}`).join(". ");
    const date = spokenDate(day, voiceLanguage);
    const speech = new SpeechSynthesisUtterance(localized(voiceLanguage,summary,
      matches.length ? `${date} रोजी बाकी ऑर्डर: ${names}` : `${date} रोजी कोणतीही बाकी ऑर्डर नाही.`,
      matches.length ? `${date} को बाकी ऑर्डर: ${names}` : `${date} को कोई बाकी ऑर्डर नहीं है।`));
    speech.lang = voiceLanguage;
    window.speechSynthesis.speak(speech);
  }
  document.getElementById("orders")?.scrollIntoView({ behavior: "smooth" });
  return;
}
setTranscript(text);


const extracted = extractVoiceOrder(text);
setCustomerName(extracted.customer);
setGarmentName(extracted.garment);
setAlteration(extracted.detail);
setPickupDate(extracted.date);

if (extracted.customer && extracted.garment && normalizePickupDate(extracted.date) && extracted.detail) {
  speakOrderDetails(extracted);
} else {
  setVoiceError("Please review the transcript and complete the missing fields before confirming.");
}
      } catch (error) {
        setVoiceError(
          error instanceof Error
            ? error.message
            : "Transcription failed."
        );
      } finally {
        if (phase.current === "processing") phase.current = "idle";
        setLoading(false);
      }
    };

    recorder.start();
    phase.current = "recording";
    setListening(true);
    setReviewListening(mode === "review");
    if (automatic) {
      reviewTimer.current = window.setTimeout(stopVoiceRecording, 8000);
    }

  } catch (error) {
    activeStream.current?.getTracks().forEach(track => track.stop());
    activeStream.current = null;
    phase.current = "idle";
    setVoiceError(
      error instanceof Error
        ? error.message
        : "Microphone access failed."
    );
  } finally {
    setStarting(false);
  }
}
  return (
    <main className="nb-studio">
      {/* NAVIGATION */}
      <nav className="nb-nav" aria-label="Main navigation">
        <a href="#home" className="nb-brand"><span className="nb-brand-mark"><Scissors size={23}/></span><span><strong>Naap Bol<span>.</span></strong><small>THE TAILOR'S STUDIO</small></span></a>
        <div className="nb-nav-links">
          <a href="#home"><ClipboardList size={17}/> Overview</a>
          <a href="#voice"><Mic size={17}/> Voice studio</a>
          <a href="#orders"><Shirt size={17}/> Order book</a>
          <a href="#gallery"><Sparkles size={17}/> Craft &amp; inspiration</a>
        </div>
        <div className="nb-nav-actions"><a href="#voice" className="nb-nav-cta"><Plus size={17}/> New order</a><UserButton/><button type="button" className="nb-menu" onClick={() => setMenuOpen(!menuOpen)} aria-label="Toggle navigation" aria-expanded={menuOpen}>{menuOpen ? <X/> : <Menu/>}</button></div>
        {menuOpen && <div className="nb-mobile-links">{[["Overview","#home"],["Voice studio","#voice"],["Order book","#orders"],["Craft & inspiration","#gallery"],["How it works","#how-it-works"],["Features","#features"]].map(([label,href]) => <a key={href} href={href} onClick={() => setMenuOpen(false)}>{label}<ChevronRight size={17}/></a>)}</div>}
      </nav>
      <div className="nb-content">
      {/* HERO */}
      <section id="home" className="nb-overview">
        <div className="nb-overview-top"><div><p className="nb-kicker">YOUR ATELIER / OVERVIEW</p><h2>Your tailoring studio.</h2><p>One place for every fitting, pickup and payment.</p></div><div className="nb-date"><CalendarDays size={17}/>{new Date().toLocaleDateString("en-IN",{day:"numeric",month:"long",year:"numeric"})}</div></div>
        <div className="nb-hero">
          <div className="nb-hero-copy"><p className="nb-kicker"><Sparkles size={15}/> CRAFT MEETS INTELLIGENCE</p><h2>Less paperwork.<br/><em>More craftsmanship.</em></h2><p>Speak your orders in your own language. Naap Bol helps turn the details into an organised order book.</p><div className="nb-hero-actions"><a href="#voice"><Mic size={19}/> Start a voice order <ArrowUpRight size={16}/></a><a href="#orders">Open order book <ChevronRight size={17}/></a></div></div>
          <div className="nb-hero-art"><StudioMotif/><span className="nb-hero-caption">THE ART OF THE FIT</span></div>
        </div>
      </section>

      {/* STATISTICS */}
      <section className="nb-stats" aria-label="Order statistics">
        <div className="nb-stat-grid">
          <Stat icon={<ClipboardList />} title="Total Orders" value={orders.length} />
          <Stat icon={<Clock />} title="Pending Orders" value={pending} />
          <Stat icon={<CheckCircle2 />} title="Completed Orders" value={completed} />
        </div>
      </section>

      {/* VOICE ASSISTANT */}
      <section id="voice" className="nb-section nb-voice">
        <div className="nb-voice-grid">
          <div className="nb-voice-intro">
            <p className="nb-kicker">01 / VOICE STUDIO</p><h2>Every word,<br/><em>in its place.</em></h2><p>Speak naturally. Review the details, make corrections and save without typing everything out.</p>
            <div className="nb-language-list"><span><Languages size={17}/> English</span><span>मराठी</span><span>हिन्दी</span></div>
            <div className="nb-command-guide"><h3>Try saying</h3><div><Mic size={17}/><span>“Riya Sharma, pink blouse, waist fitting, pickup Friday.”</span></div><div><CalendarDays size={17}/><span>“What is due tomorrow?”</span></div><div><Ruler size={17}/><span>“Show measurements for order 5.”</span></div><div><CheckCircle2 size={17}/><span>“Complete order number 5.”</span></div></div>
            <p className="nb-privacy-note"><ShieldCheck size={17}/> Review before saving. You're always in control.</p>
          </div>
          <div className="nb-voice-card">
            <div className="nb-card-top"><span><span className="nb-live-dot"/> {listening ? "MICROPHONE ACTIVE" : speaking ? "READING ORDER" : loading ? "PROCESSING" : "VOICE ASSISTANT"}</span><span>NB / 01</span></div>
            <div className={`nb-mic-orb ${listening ? "nb-mic-active" : ""}`}>
              <Mic size={38} />
            </div>

            <h3 className="nb-voice-heading" aria-live="polite">
              {speaking ? "Reading your order…" : reviewListening ? "Listening for confirmation…" : listening ? "Listening…" : starting ? "Opening microphone…" : "Ready for a new order?"}
            </h3>

            <p className="mx-auto mt-3 max-w-sm text-sm leading-6 text-gray-500">
              {speaking
                ? "The microphone will open when playback finishes."
                : reviewListening
                ? "Say Yes, No, or a correction. If recording started automatically, it stops after 8 seconds."
                : listening
                ? "Tap Stop Recording when you finish speaking."
                : "Speak an order, ask what is due on Friday, or say “Show measurements for order 5”."}
            </p>

            <label className="mt-5 block text-sm font-semibold text-[#173f35]">Voice response language
              <select value={voiceLanguage} disabled={loading || listening || starting || speaking || savingOrder}
                onChange={e => setVoiceLanguage(e.target.value as VoiceLanguage)} className="ml-2 rounded-lg border border-[#e6dcc7] bg-white p-2">
                <option value="en-IN">English</option><option value="mr-IN">मराठी</option><option value="hi-IN">हिन्दी</option>
              </select>
            </label>
            <button
              disabled={loading || starting || speaking || savingOrder}
              onClick={handleVoiceRecording}
              className={`mx-auto mt-7 flex items-center justify-center gap-3 rounded-full px-9 py-4 font-semibold text-white transition hover:-translate-y-1 ${
                listening ? "bg-[#b18b48]" : "bg-[#173f35] hover:bg-[#245b4a]"
              }`}
            >
              <Mic size={21} />
              {listening ? "Stop Recording" : "Start Recording"}
            </button>

                {loading && (
                  <p className="mt-5 text-sm text-[#a17d40]">
                        Converting your voice into text...
                  </p>
            )}

{transcript && (
  <div className="mt-5 rounded-xl bg-[#f1e8d5] p-4 text-left">
    <p className="font-bold text-[#173f35]">
      Transcribed Text:
    </p>
    <p className="mt-2 text-sm text-gray-700">
      {transcript}
    </p>
  </div>
)}
{transcript && (
  <div className="mt-5 space-y-3 rounded-xl border border-[#e6dcc7] bg-[#fcfbf8] p-5 text-left">

    <h3 className="font-bold text-[#173f35]">
      Review Your Order
    </h3>

    <p className="text-xs text-gray-500">
      Check the details before saving. Speak corrections in English, Marathi or Hindi, one field at a time.
    </p>

    <input
      disabled={loading || listening || starting || speaking || savingOrder}
      value={customerName}
      onChange={(e) => setCustomerName(e.target.value)}
      aria-label="Customer name" placeholder="Customer name"
      className="w-full rounded-lg border p-3 outline-none"
    />

    <input
      disabled={loading || listening || starting || speaking || savingOrder}
      value={garmentName}
      onChange={(e) => setGarmentName(e.target.value)}
      aria-label="Garment name" placeholder="Garment name"
      className="w-full rounded-lg border p-3 outline-none"
    />

    <input
      disabled={loading || listening || starting || speaking || savingOrder}
      value={alteration}
      onChange={(e) => setAlteration(e.target.value)}
      aria-label="Alteration details" placeholder="Alteration details"
      className="w-full rounded-lg border p-3 outline-none"
    />

    <input
      disabled={loading || listening || starting || speaking || savingOrder}
      value={pickupDate}
      onChange={(e) => setPickupDate(e.target.value)}
      aria-label="Pickup date (e.g. Friday or DD/MM/YYYY)" placeholder="Pickup date (e.g. Friday or DD/MM/YYYY)"
      className="w-full rounded-lg border p-3 outline-none"
    />
    {pickupDate && <p className="text-xs text-[#806331]">{normalizePickupDate(pickupDate) ? `Pickup: ${formatPickupDate(normalizePickupDate(pickupDate)!)}` : "Enter a valid date."}</p>}

    <div className="grid gap-3">
  {(speaking || reviewListening) && (
    <button type="button" onClick={cancelVoiceReview}
      className="h-12 w-full rounded-full border border-[#c6a15b] text-[#173f35] font-semibold">
      Cancel Voice Review
    </button>
  )}
  <button
    type="button"
    disabled={loading || starting || speaking || savingOrder}
    onClick={() => {
      if (phase.current === "recording") stopVoiceRecording();
      else if (phase.current === "idle") void startVoiceRecording("review");
    }}
    className="flex h-12 w-full items-center justify-center gap-2 rounded-full border border-[#173f35] px-4 font-semibold text-[#173f35] disabled:opacity-50"
  >
    <Mic size={18} aria-hidden="true" />
    {loading
      ? "Processing…"
      : listening
        ? "Stop Recording"
        : "Speak a Correction or Save"}
  </button>

  <button
    type="button"
    disabled={loading || listening || starting || speaking || savingOrder}
    onClick={readOrderAloud}
    className="flex h-12 w-full items-center justify-center gap-2 rounded-full border border-[#173f35] px-4 font-semibold text-[#173f35] disabled:opacity-50"
  >
    <Volume2 size={18} aria-hidden="true" />
    Read Order Aloud
  </button>

  <button
    type="button"
    disabled={loading || listening || starting || speaking || savingOrder}
    onClick={() => void saveVoiceOrder()}
    className="flex h-12 w-full items-center justify-center rounded-full bg-[#173f35] px-4 font-semibold text-white disabled:opacity-50"
  >
    {savingOrder ? "Saving…" : "Save Order"}
  </button>
</div>

  </div>
)}

{measurementMessage && (
  <p role="status" className="mt-4 rounded-xl bg-[#f1e8d5] p-3 text-sm text-[#173f35]">{measurementMessage}</p>
)}
{measurementResult && (
  <section className="mt-5 rounded-xl border border-[#e6dcc7] bg-[#fcfbf8] p-5 text-left" aria-label="Measurement lookup result" aria-live="polite">
    <div className="flex items-center gap-2 font-bold text-[#173f35]"><Ruler size={19} /> Latest saved fitting</div>
    <p className="mt-2 font-semibold text-[#173f35]">{measurementResult.customer} · {measurementResult.fit.garment}</p>
    <p className="mt-1 text-xs text-gray-500">Order #{measurementResult.fit.orderId} · {new Date(measurementResult.fit.recorded).toLocaleDateString("en-IN")}</p>
    <div className="mt-3 grid grid-cols-2 gap-2">
      {measurementFields.filter(key => measurementResult.fit.values[key]?.trim()).map(key => (
        <div key={key} className="rounded-lg border border-[#e6dcc7] bg-white p-3">
          <p className="text-xs text-gray-500">{measurementLabels[key]}</p>
          <p className="mt-1 font-bold text-[#173f35]">{measurementResult.fit.values[key]} {measurementResult.fit.unit}</p>
        </div>
      ))}
    </div>
    <p className="mt-3 text-xs text-gray-500">Check the customer and garment before reusing these measurements. For customers with the same name, search by order number instead.</p>
    <div className="mt-4 flex flex-wrap gap-3">
      <button type="button" disabled={loading || listening || starting || speaking || savingOrder} onClick={() => speakMeasurementResponse(`${measurementResult.customer}, ${measurementResult.fit.garment}. ${describeMeasurement(measurementResult.fit, voiceLanguage)}.`)} className="inline-flex items-center gap-2 rounded-full border border-[#173f35] px-4 py-2 text-sm font-semibold text-[#173f35] disabled:opacity-50"><Volume2 size={16} /> Read aloud</button>
      <button type="button" onClick={() => { setSearch(`id: ${measurementResult.fit.orderId}`); document.getElementById("orders")?.scrollIntoView({ behavior: "smooth" }); }} className="rounded-full bg-[#173f35] px-4 py-2 text-sm font-semibold text-white">View order</button>
    </div>
  </section>
)}
{voiceError && (
  <p role="status" className="mt-4 text-sm text-red-600">
    {voiceError}
  </p>
)}

            <div className="mt-7 flex items-center justify-center gap-2 text-xs text-gray-400">
              <Volume2 size={16} />
              Review the details before saving
            </div>
          </div>
        </div>
      </section>

      {/* ORDERS */}
      <section id="orders" className="nb-section nb-orders">
        <div className="mx-auto w-full max-w-[1500px] px-5 sm:px-8 md:px-12">
          <div className="flex flex-wrap items-end justify-between gap-5">
            <div>
              <p className="text-xs font-bold tracking-[3px] text-[#a17d40]">
                02 / ORDER BOOK
              </p>
              <h2 className="mt-3 text-3xl font-bold text-[#173f35] md:text-4xl">
                Your orders
              </h2>
            </div>

            <button onClick={addOrder} className="rounded-full bg-[#173f35] px-6 py-3 font-semibold text-white transition hover:bg-[#245b4a]">
              <Plus className="mr-2 inline" size={18} /> Add order
            </button>
          </div>

          <div className="nb-order-shell">
            <div className="relative">
              <Search className="absolute left-4 top-3.5 text-gray-400" size={19} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search customer, order or garment" placeholder="Search customer, order or garment..."
                className="w-full rounded-xl border border-[#e8e1d2] bg-[#fcfbf8] py-3 pl-12 pr-4 outline-none focus:border-[#c6a15b]"
              />
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {[["All orders", ""], ["Pending", "status: pending"], ["Completed", "status: completed"], ["Due today", "due: today"], ["Due tomorrow", "due: tomorrow"]].map(([label, value]) => (
                <button key={label} type="button" onClick={() => setSearch(value)} className={`rounded-full border border-[#e6dcc7] px-4 py-2 text-xs font-semibold ${search === value ? "bg-[#173f35] text-white" : "text-[#173f35]"}`}>{label}</button>
              ))}
            </div>
            {statusMessage && <p role="status" className="mt-3 rounded-xl bg-[#e8f1e9] p-3 text-sm text-[#245b4a]">{statusMessage}</p>}
            {orders.some(order => order.status === "Pending" && !/^\d{4}-\d{2}-\d{2}$/.test(order.date)) && <p className="mt-3 text-xs text-[#916c2c]">Some older orders have relative pickup dates. Open All orders and use Edit date to set their actual calendar date.</p>}
            <div className="nb-money-grid">
              {[["Total billed",totals.total],["Received",totals.paid],["Balance due",totals.due]].map(([label,value]) => <div key={label}><p className="text-xs">{label}</p><p className="break-all font-bold">{rupees(Number(value))}</p></div>)}
            </div>
            <div className="mt-6 space-y-4">
              {filteredOrders.map((order) => (
                <div key={order.id} className="nb-order-card">
                  <div className="nb-order-identity">
                    <div className="rounded-xl bg-[#edf0e9] p-3 text-[#245b4a]">
                      <Shirt size={26} />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-[#a17d40]">ORDER #{order.id}</p>
                      <h3 className="mt-1 font-bold text-[#173f35]">{order.garment}</h3>
                      <p className="mt-1 text-sm text-gray-500">{order.customer} · {order.detail}</p>
                    </div>
                  </div>

                  <div className="nb-order-actions">
                    <div className="text-right text-sm text-gray-500">
                      <CalendarDays className="mr-1 inline" size={15} />
                      {formatPickupDate(order.date)}
                      <button type="button" onClick={() => void editPickupDate(order)} className="mt-1 block w-full text-xs font-semibold text-[#916c2c] underline">Edit date</button>
                    </div>
                    <span className={`rounded-full px-4 py-2 text-xs font-bold ${
                      order.status === "Pending"
                        ? "bg-[#f8ecd5] text-[#916c2c]"
                        : "bg-[#e8f1e9] text-[#245b4a]"
                    }`}>
                      {order.status}
                    </span>
                    <button type="button" disabled={updatingStatus !== null}
                      onClick={() => void updateOrderStatus(order.id, order.status === "Pending" ? "Completed" : "Pending")}
                      className="rounded-full border border-[#c6a15b] px-3 py-2 text-xs font-semibold text-[#173f35] transition hover:bg-[#f0e8d7] disabled:opacity-50">
                      {updatingStatus === order.id ? "Updating…" : order.status === "Pending" ? "Mark completed" : "Reopen"}
                    </button>
                  </div>
                  <OrderTools order={order} userId={userId} />
                  <ExtraOrderTools order={order} userId={userId} />
                </div>
              ))}

              {orderStorageError && (
                <p role="alert" className="py-3 text-sm text-red-700">{orderStorageError}</p>
              )}
              {filteredOrders.length === 0 && (
                <div className="nb-empty"><span><ClipboardList size={30}/></span><h3>{orders.length ? "No matching orders" : "Your order book starts here."}</h3><p>{orders.length ? "Try a different search or filter." : "Create your first order by speaking or entering the details manually."}</p>{orders.length ? <button type="button" onClick={() => setSearch("")}>Clear filters</button> : <a href="#voice"> <Mic size={17}/> Start a voice order</a>}</div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* PHOTO COLLECTION */}
      <section id="gallery" className="nb-section nb-gallery">
        <div className="mx-auto w-full max-w-[1500px] px-5 sm:px-8 md:px-12">
          <div className="mb-9 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-bold tracking-[3px] text-[#a17d40]">
                THE TAILORING WORLD
              </p>
              <h2 className="mt-3 text-3xl font-bold text-[#173f35] md:text-4xl">
                Crafted with care.
              </h2>
            </div>
            <span className="text-sm text-gray-500">Style · Precision · Craft</span>
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <PhotoCard
              src={photos.sewing}
              title="The art of making"
              className="sm:col-span-2"
            />
            <PhotoCard src={photos.fabric} title="Every thread matters" />
            <PhotoCard src={photos.fashion} title="Made for your style" />
          </div>

          <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2">
            <PhotoCard src={photos.clothes} title="Your style, your fit" />
            <div className="flex min-h-[250px] flex-col justify-center rounded-3xl bg-[#173f35] p-8 text-white md:p-12">
              <Scissors className="text-[#e6d4a8]" size={36} />
              <h3 className="mt-5 text-3xl font-bold">Speak. Save. Sew.</h3>
              <p className="mt-3 text-sm text-[#d0d9d3]">
                Less paperwork. More craftsmanship.
              </p>
              <a href="#voice" className="mt-6 inline-flex items-center text-sm font-semibold text-[#e6d4a8]">
                Explore voice orders <ArrowUpRight className="ml-2" size={17} />
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* HOW IT WORKS */}
      <section id="how-it-works" className="nb-section nb-how">
        <div className="mx-auto w-full max-w-[1500px] px-5 sm:px-8 md:px-12">
          <div className="text-center">
            <p className="text-xs font-bold tracking-[3px] text-[#a17d40]">
              SIMPLE BY DESIGN
            </p>
            <h2 className="mt-4 text-3xl font-bold text-[#173f35] md:text-4xl">
              How Naap Bol works
            </h2>
          </div>

          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <Step number="01" icon={<Mic />} title="Speak" description="Tell us about the fitting." />
            <Step number="02" icon={<Sparkles />} title="Understand" description="Organise every instruction." />
            <Step number="03" icon={<ShieldCheck />} title="Confirm" description="Review and correct details." />
            <Step number="04" icon={<PackageCheck />} title="Save" description="Keep the order organised." />
          </div>
        </div>
      </section>

      {/* FEATURES */}
      <section id="features" className="nb-section nb-features bg-[#173f35] text-white">
        <div className="mx-auto w-full max-w-[1500px] px-5 sm:px-8 md:px-12">
          <div className="max-w-2xl">
            <p className="text-xs font-bold tracking-[3px] text-[#e6d4a8]">
              MADE FOR EVERYDAY TAILORING
            </p>
            <h2 className="mt-4 text-3xl font-bold md:text-5xl">
              More than an order book.
              <span className="text-[#e6d4a8]"> Your smart assistant.</span>
            </h2>
          </div>

          <div className="mt-12 grid gap-5 md:grid-cols-3">
            <Feature icon={<Languages />} title="Speak your language" description="Marathi, Hindi and English support." />
            <Feature icon={<Ruler />} title="Clear fitting details" description="Measurements and alterations organised." />
            <Feature icon={<CalendarDays />} title="Pickup tracking" description="Find pending orders by delivery date." />
          </div>
        </div>
      </section>

      {/* FINAL CTA */}
      <section className="nb-section nb-final-cta px-5 text-center">
        <div className="mx-auto max-w-3xl">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#f0e7d4] text-[#a17d40]">
            <Scissors size={32} />
          </div>
          <h2 className="mt-7 text-3xl font-bold text-[#173f35] md:text-4xl">
            Less confusion. Better fittings.
          </h2>
          <p className="mt-4 text-gray-500">
            Let your voice do the paperwork.
          </p>
          <a href="#voice" className="mt-8 inline-flex rounded-full bg-[#173f35] px-8 py-4 font-semibold text-white transition hover:-translate-y-1 hover:bg-[#245b4a]">
            Get Started <ArrowUpRight className="ml-2" size={18} />
          </a>
        </div>
      </section>

      </div>
      {/* FOOTER */}
      <footer className="nb-footer border-t border-[#e7dfd0] bg-[#f0eee6]">
        <div className="mx-auto flex w-full max-w-[1500px] flex-wrap items-center justify-between gap-5 px-5 py-8 sm:px-8 md:px-12">
          <div className="flex items-center gap-3">
            <Scissors className="text-[#a17d40]" size={24} />
            <div>
              <p className="font-bold text-[#173f35]">Naap Bol.</p>
              <p className="text-xs text-gray-500">Speak. Save. Sew.</p>
            </div>
          </div>
          <p className="text-sm text-gray-500">A smarter order book for neighbourhood tailors.</p>
          <p className="text-xs text-gray-400">© 2026 Naap Bol</p>
        </div>
      </footer>
    </main>
  );
}


const studioPatterns = [
  {
    name: "SHIRT", outline: "M165 37L128 49 84 102 126 131 147 105 145 296H295L293 105 314 131 356 102 312 49 275 37 254 58 220 75 186 58Z",
    stitch: "M165 37L186 82 220 75 254 82 275 37M220 75V296M145 278H295M147 105L165 37M293 105L275 37",
    details: "M250 116H280V153L265 162 250 153Z M155 111L160 258M285 111L280 258",
    buttons: [100, 134, 168, 202, 236, 270],
  },
  {
    name: "T-SHIRT", outline: "M180 52L129 65 76 121 121 160 151 129 147 285H293L289 129 319 160 364 121 311 65 260 52Q252 84 220 84Q188 84 180 52Z",
    stitch: "M177 57Q186 94 220 94Q254 94 263 57M151 129L129 65M289 129L311 65M148 274H292M84 114L128 151M356 114L312 151",
    details: "M160 171Q166 211 160 255M280 171Q274 211 280 255",
    buttons: [],
  },
  {
    name: "KURTA", outline: "M176 29L144 43 104 66 86 186 126 194 150 100 142 295H298L290 100 314 194 354 186 336 66 296 43 264 29 253 44H187Z",
    stitch: "M176 29L187 44V60H253V44M220 60V146M142 286H298M150 100L144 43M290 100L296 43M143 240V295M297 240V295M89 175L128 183M312 183L351 175",
    details: "M210 60V145H230V60M159 140L169 211M281 140L271 211",
    buttons: [76, 99, 122],
  },
  {
    name: "BLOUSE", outline: "M176 74L138 85 94 131 113 179 153 163 159 202 151 258H289L281 202 287 163 327 179 346 131 302 85 264 74Q248 144 220 144Q192 144 176 74Z",
    stitch: "M172 82Q188 154 220 154Q252 154 268 82M153 163L138 85M287 163L302 85M153 246H287M220 154V258M103 166L148 151M292 151L337 166",
    details: "M159 202Q179 193 191 181M281 202Q261 193 249 181M184 256L193 215 203 256M237 256L247 215 256 256",
    buttons: [171, 194, 217, 240],
  },
  {
    name: "TROUSERS", outline: "M151 42Q220 49 289 42L297 104 315 296H242L220 151 198 296H125L143 104Z",
    stitch: "M149 61Q220 68 291 61M220 64V145M146 92L132 281M294 92L308 281M126 284H200M240 284H314",
    details: "M158 68Q160 106 187 116M282 68Q280 106 253 116M220 64H234V107Q233 125 220 133M184 63V50M256 63V50M165 130L161 272M275 130L279 272",
    buttons: [74],
  },
];

function StudioMotif() {
  const [paused, setPaused] = useState(false);
  return (
    <div className={`nb-pattern-player${paused ? " nb-pattern-paused" : ""}`}>
      <svg viewBox="0 0 440 340" fill="none" aria-hidden="true" className="nb-motif nb-motif-loop" xmlns="http://www.w3.org/2000/svg">
        <g stroke="currentColor" opacity=".16" strokeWidth=".8">
          {Array.from({ length: 9 }, (_, i) => <path key={`v${i}`} d={`M${40 + i * 45} 12V328`} />)}
          {Array.from({ length: 7 }, (_, i) => <path key={`h${i}`} d={`M12 ${35 + i * 45}H428`} />)}
        </g>
        <g stroke="currentColor" strokeWidth="1.4" opacity=".65" strokeLinecap="round">
          <path d="M369 60V270M363 60H375M363 270H375" />
          {Array.from({ length: 10 }, (_, i) => <path key={i} d={`M369 ${80 + i * 20}H${i % 2 ? 376 : 380}`} />)}
        </g>
        <g fill="currentColor" fontFamily="monospace" fontSize="9" letterSpacing="1.2">
          <text x="20" y="22">PATTERN / NB</text>
          <text x="382" y="57">01</text><text x="382" y="275">10</text>
        </g>
        {studioPatterns.map((pattern, index) => (
          <g key={pattern.name} className={`nb-loop-frame${index === 0 ? " nb-loop-first" : ""}`} style={{ "--nb-frame-delay": `${index * 6}s` } as React.CSSProperties}>
            <g stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
              <path className="nb-loop-outline" pathLength="1" d={pattern.outline} />
              <path className="nb-loop-stitch" d={pattern.stitch} strokeDasharray="5 6" opacity=".7" />
              <path className="nb-loop-detail" pathLength="1" d={pattern.details} opacity=".65" />
              {pattern.buttons.map((y, i) => <circle key={y} className="nb-loop-button" style={{ "--nb-button-delay": `${i * .12}s` } as React.CSSProperties} cx={pattern.name === "TROUSERS" ? 228 : 226} cy={y} r="2.5" />)}
              <path className="nb-loop-measure" pathLength="1" d="M65 110V291M60 116L65 110 70 116M60 285L65 291 70 285M110 313H330M116 308L110 313 116 318M324 308L330 313 324 318" opacity=".8" />
            </g>
            <g className="nb-loop-scan" pointerEvents="none">
              <rect x="76" y="39" width="288" height="17" rx="3" fill="#e5c994" opacity=".055" />
              <path d="M76 48H364" stroke="#f6deb1" strokeWidth="1" opacity=".9" />
              <circle cx="220" cy="48" r="2.8" fill="#ffe4b5" />
            </g>
            <g className="nb-loop-label" fill="currentColor" fontFamily="monospace" fontSize="9" letterSpacing="1.1">
              <text x="27" y="218" transform="rotate(-90 27 218)">LENGTH / A</text>
              <text x="220" y="327" textAnchor="middle">WIDTH / B</text>
              <text x="420" y="22" textAnchor="end">{String(index + 1).padStart(2, "0")} / {pattern.name}</text>
            </g>
          </g>
        ))}
      </svg>
      <div className="nb-pattern-controls">
        <button type="button" onClick={() => setPaused(value => !value)} aria-pressed={paused} className="nb-pattern-toggle" aria-label={paused ? "Resume garment animation" : "Pause garment animation"}>
          {paused ? "▶ Play" : "Ⅱ Pause"}
        </button>
      </div>
    </div>
  );
}

function PhotoCard({
  src,
  title,
  className = "",
}: {
  src: string;
  title: string;
  className?: string;
}) {
  return (
    <div className={`group relative h-[280px] overflow-hidden rounded-3xl sm:h-[330px] ${className}`}>
      <img
        src={src}
        alt={title}
        className="h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-105"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-transparent" />
      <h3 className="absolute bottom-6 left-6 text-xl font-bold text-white sm:text-2xl">
        {title}
      </h3>
    </div>
  );
}

function Stat({
  icon,
  title,
  value,
}: {
  icon: React.ReactNode;
  title: string;
  value: number;
}) {
  return (
    <div className="flex items-center justify-center gap-5">
      <div className="rounded-2xl border border-[#c6a15b]/40 bg-white/5 p-4 text-[#e6d4a8]">
        {icon}
      </div>
      <div>
        <p className="text-sm text-[#d0d9d3]">{title}</p>
        <p className="mt-1 text-3xl font-bold">{value}</p>
      </div>
    </div>
  );
}

function Step({
  number,
  icon,
  title,
  description,
}: {
  number: string;
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="rounded-2xl border border-[#e1d7c3] bg-[#f8f7f2] p-6 transition duration-300 hover:-translate-y-2 hover:shadow-xl">
      <div className="flex items-center justify-between">
        <div className="rounded-xl bg-[#173f35] p-3 text-[#e6d4a8]">{icon}</div>
        <span className="text-3xl font-bold text-[#d9c9a5]">{number}</span>
      </div>
      <h3 className="mt-6 text-xl font-bold text-[#173f35]">{title}</h3>
      <p className="mt-2 text-sm leading-6 text-gray-500">{description}</p>
    </div>
  );
}

function Feature({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-7 transition duration-300 hover:-translate-y-2 hover:border-[#c6a15b]/60 hover:bg-white/10">
      <div className="inline-flex rounded-xl bg-[#c6a15b]/15 p-4 text-[#e6d4a8]">
        {icon}
      </div>
      <h3 className="mt-5 text-xl font-bold">{title}</h3>
      <p className="mt-2 text-sm leading-6 text-[#d0d9d3]">{description}</p>
    </div>
  );
}

// Optional details live on the existing IndexedDB order record; no migration
// or replacement of the account database is necessary for non-indexed fields.
function ExtraOrderTools({ order, userId }: { order: Order; userId: string }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<OrderExtras>(() => order.extras ?? blankExtras());
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const qrRef = useRef<HTMLDivElement>(null);
  const saved = order.extras ?? blankExtras();
  const button = "rounded-full border border-[#c6a15b] px-4 py-2 text-xs font-semibold text-[#173f35] disabled:opacity-50";
  const field = "mt-1 w-full rounded-lg border border-[#e6dcc7] bg-white p-2 text-sm";
  const savedBalance = Math.max(0, Number(saved.total || 0) - Number(saved.advance || 0));
  const qrValue = `Naap Bol | Order #${order.id}`;

  async function uploadPhoto(file: File | undefined) {
    if (!file || busy) return;
    if (!file.type.match(/^image\/(jpeg|png|webp)$/i) || file.size > 15 * 1024 * 1024) {
      setMessage("Choose a JPG, PNG or WebP image under 15 MB."); return;
    }
    setBusy(true); setMessage("");
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const scale = Math.min(1, 1000 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Photo canvas unavailable");
      ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const photo = canvas.toDataURL("image/jpeg", 0.8);
      setDraft(old => ({ ...old, photo, pins: [] }));
      setMessage("Photo ready. Click an alteration area to add a marker, then save details.");
    } catch { setMessage("Unable to open this photo. Try a different image."); }
    finally { URL.revokeObjectURL(url); setBusy(false); }
  }

  async function saveDetails() {
    if (busy) return;
    const total = Number(draft.total || 0), advance = Number(draft.advance || 0);
    const validMoney = (v: string) => v === "" || /^\d+(?:\.\d{1,2})?$/.test(v.trim());
    if (!validMoney(draft.total) || !validMoney(draft.advance) || !Number.isFinite(total) || !Number.isFinite(advance) || total < 0 || advance < 0 || advance > total || total > 10000000) {
      setMessage("Enter valid amounts in rupees (up to two decimal places); received amount cannot exceed total."); return;
    }
    const extras: OrderExtras = { ...draft, total: draft.total.trim(), advance: draft.advance.trim(), garments: draft.garments.map(g => g.trim()).filter(Boolean), pins: draft.pins.map(pin => ({ ...pin, note: pin.note.trim() })) };
    setBusy(true); setMessage("");
    try {
      // Dexie stores arbitrary non-indexed properties in existing records.
      const changes = { extras } as Partial<StoredOrder> & { extras: OrderExtras };
      const updated = await getAccountDatabase(userId).orders.update(order.id, changes);
      if (!updated) throw new Error("Order no longer exists");
      setDraft(extras); setMessage("Order details saved.");
    } catch { setMessage("Unable to save details. Your changes are still available here."); }
    finally { setBusy(false); }
  }

  function printTag() {
    const svg = qrRef.current?.querySelector("svg");
    if (!svg) return;
    const popup = window.open("", "_blank", "width=520,height=620");
    if (!popup) { setMessage("Allow pop-ups to print the tag."); return; }
    popup.opener = null;
    const doc = popup.document;
    doc.title = `Naap Bol - Order ${order.id}`;
    doc.body.style.cssText = "font-family:Arial,sans-serif;text-align:center;padding:20px;color:#111;background:white";
    const h = doc.createElement("h2"); h.textContent = `Naap Bol · Order #${order.id}`;
    const garment = doc.createElement("p"); garment.textContent = [order.garment, ...saved.garments].join(" / ");
    const pickup = doc.createElement("p"); pickup.textContent = `Pickup: ${formatPickupDate(order.date)}`;
    doc.body.append(h, garment, pickup, doc.importNode(svg, true));
    const hint = doc.createElement("p"); hint.textContent = "Scan for the order number; search in your Naap Bol account.";
    doc.body.append(hint);
    const print = doc.createElement("button"); print.textContent = "Print tag";
    print.onclick = () => { print.style.display = "none"; popup.print(); print.style.display = "inline-block"; };
    doc.body.append(print);
  }
  const receipt = [
    `Naap Bol | Order #${order.id}`, `Customer: ${order.customer}`,
    `Garments: ${[order.garment, ...saved.garments].join(", ")}`, `Alteration: ${order.detail || "—"}`,
    `Pickup: ${formatPickupDate(order.date)}`, `Status: ${order.status}`,
    ...(saved.total ? [`Total: ${rupees(Number(saved.total))}`, `Received: ${rupees(Number(saved.advance || 0))}`, `Balance: ${rupees(savedBalance)}`] : []),
  ].join("\n");
  return <section className="w-full border-t border-[#eee9de] pt-3">
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className={button} aria-expanded={open} onClick={() => {
        if (!open) { setDraft(order.extras ?? blankExtras()); setMessage(""); }
        setOpen(!open);
      }}>{open ? "Close order details" : "Payments · Garments · Photo · QR tag"}</button>
      {saved.total !== "" && <span className="text-xs font-semibold text-[#173f35]">Balance: {rupees(savedBalance)}</span>}
      {saved.garments.length > 0 && <span className="text-xs text-gray-500">{1 + saved.garments.length} garments</span>}
      <a className="text-xs font-semibold text-[#173f35] underline" target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(receipt)}`}>Share detailed receipt</a>
    </div>
    {open && <div className="mt-3 space-y-5 rounded-xl border border-[#e6dcc7] bg-[#fcfbf8] p-4">
      <div>
        <h4 className="font-bold text-[#173f35]">Payment tracking</h4>
        <div className="mt-2 grid grid-cols-2 gap-3">
          <label className="text-xs font-semibold">Total amount (₹)<input className={field} type="number" min="0" step="0.01" value={draft.total} disabled={busy} onChange={e => setDraft(old => ({...old,total:e.target.value}))}/></label>
          <label className="text-xs font-semibold">Amount received (₹)<input className={field} type="number" min="0" step="0.01" value={draft.advance} disabled={busy} onChange={e => setDraft(old => ({...old,advance:e.target.value}))}/></label>
        </div>
        <p className="mt-2 text-sm font-semibold text-[#173f35]">Balance: {rupees(Math.max(0, (Number(draft.total)||0)-(Number(draft.advance)||0)))}</p>
      </div>
      <div>
        <h4 className="font-bold text-[#173f35]">Garments in this order</h4>
        <p className="mt-2 rounded-lg bg-white p-2 text-sm">Primary: {order.garment}</p>
        {draft.garments.map((garment, index) => <div className="mt-2 flex items-center gap-2" key={index}>
          <input aria-label={`Additional garment ${index+1}`} placeholder="Garment name and alteration" className={field} value={garment} maxLength={160} disabled={busy} onChange={e => setDraft(old => ({...old,garments:old.garments.map((g,i)=>i===index?e.target.value:g)}))}/>
          <button type="button" disabled={busy} className={button} onClick={() => setDraft(old => ({...old,garments:old.garments.filter((_,i)=>i!==index)}))}>Remove</button>
        </div>)}
        <button type="button" disabled={busy || draft.garments.length>=20} className={`${button} mt-2`} onClick={() => setDraft(old => ({...old,garments:[...old.garments,""]}))}>+ Add garment</button>
        <p className="mt-2 text-xs text-gray-500">All garments share the pickup and status. Add garment-specific alterations in each field; the Measurement Book is linked to the primary garment.</p>
      </div>
      <div>
        <h4 className="font-bold text-[#173f35]">Garment photo &amp; alteration markers</h4>
        <input aria-label="Upload garment photo" type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} className="mt-2 block w-full text-sm" onChange={e => { void uploadPhoto(e.target.files?.[0]); e.currentTarget.value=""; }}/>
        {draft.photo && <>
          <p className="my-2 text-xs text-gray-600">Click or tap the photo to mark an alteration area.</p>
          <div className="relative inline-block max-w-full overflow-hidden rounded-lg border bg-white align-top">
            <img src={draft.photo} alt="Garment; tap an area to add an alteration marker" className="block max-h-[400px] max-w-full cursor-crosshair" onClick={e => {
              if (busy || draft.pins.length>=20) return;
              const r = e.currentTarget.getBoundingClientRect();
              setDraft(old => ({...old,pins:[...old.pins,{x:(e.clientX-r.left)/r.width*100,y:(e.clientY-r.top)/r.height*100,note:""}]}));
            }}/>
            {draft.pins.map((pin,i)=><span key={i} className="pointer-events-none absolute flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-red-600 text-xs font-bold text-white" style={{left:`${pin.x}%`,top:`${pin.y}%`}}>{i+1}</span>)}
          </div>
          {draft.pins.map((pin,i)=><div key={i} className="mt-2 flex items-center gap-2"><span className="text-xs font-bold text-red-700">{i+1}</span><input className={field} aria-label={`Marker ${i+1} note`} placeholder="Alteration note" maxLength={160} value={pin.note} disabled={busy} onChange={e => setDraft(old => ({...old,pins:old.pins.map((p,j)=>j===i?{...p,note:e.target.value}:p)}))}/><button type="button" disabled={busy} className={button} onClick={()=>setDraft(old=>({...old,pins:old.pins.filter((_,j)=>j!==i)}))}>Remove</button></div>)}
          <button type="button" disabled={busy} className={`${button} mt-3`} onClick={()=>setDraft(old=>({...old,photo:"",pins:[]}))}>Remove photo</button>
        </>}
      </div>
      <button type="button" disabled={busy} onClick={()=>void saveDetails()} className="rounded-full bg-[#173f35] px-5 py-3 text-sm font-semibold text-white disabled:opacity-50">{busy?"Working…":"Save order details"}</button>
      {message && <p role="status" className="text-sm text-[#173f35]">{message}</p>}
      <div className="border-t border-[#e6dcc7] pt-4">
        <h4 className="font-bold text-[#173f35]">Printable QR tag</h4>
        <div ref={qrRef} className="mt-2 inline-block rounded-lg bg-white p-2"><QRCodeSVG value={qrValue} size={144} marginSize={4} title={`Order ${order.id}`} /></div>
        <p className="mt-2 text-xs text-gray-500">QR contains only the local order number; it does not expose customer details or open an online order.</p>
        <button type="button" className={`${button} mt-2`} onClick={printTag}>Print garment tag</button>
      </div>
    </div>}
  </section>;
}
