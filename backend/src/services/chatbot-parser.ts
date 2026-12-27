/**
 * Deterministic parsing of public chat messages in English, Hindi, Gujarati and
 * their romanized forms. No database, network or tenant state lives here.
 */
import { getISTDateParts } from "./appointment-schedule.service";
import { isMedicalPhrase, visitRequest, words } from "./chatbot-specialty";

const letter = "[\\p{L}\\p{M}]";
const whole = (terms: string) => new RegExp("(?<!" + letter + ")(?:" + terms + ")(?!" + letter + ")", "gu");
const scriptWords: [RegExp, string][] = ([
  ["बीता कल|गया कल", "yesterday"], ["आज|આજે|આજ", "today"], ["कल|આવતીકાલે|આવતી કાલે|કાલે|કાલ", "tomorrow"], ["परसों|પરમદિવસે|પરમ દિવસે", "parso"],
  ["रविवार|इतवार|રવિવાર|રવિવારે", "sunday"], ["सोमवार|સોમવાર|સોમવારે", "monday"], ["मंगलवार|મંગળવાર|મંગળવારે", "tuesday"],
  ["बुधवार|બુધવાર|બુધવારે", "wednesday"], ["गुरुवार|गुरूवार|बृहस्पतिवार|ગુરુવાર|ગુરુવારે", "thursday"],
  ["शुक्रवार|શુક્રવાર|શુક્રવારે", "friday"], ["शनिवार|શનિવાર|શનિવારે", "saturday"],
  ["उम्र|आयु|ઉંમર|ઉમર", "age"], ["साल|वर्ष|વર્ષ|વરસ|વર્ષની|વર્ષનો", "years"], ["महीने|महीना|माह|મહિના|મહિનો", "months"],
  ["नाम|નામ", "name"], ["है|हैं|છે", "hai"], ["सुबह|સવારે|સવાર", "morning"], ["शाम|સાંજે|સાંજ", "evening"], ["रात|રાત્રે|રાતે", "night"],
  ["दोपहर|બપોરે|બપોર", "afternoon"], ["बजे|વાગ્યે|વાગે", "baje"], ["तारीख|તારીખ|તારીખે", "tarikh"], ["से|થી", "se"],
  ["मोबाइल|मोबाईल|फोन|મોબાઇલ|ફોન", "phone"], ["और|અને", "and"], ["मेरा|મારું|મારુ", "mera"],
] as [string, string][]).map(([terms, english]) => [whole(terms), " " + english + " "]);

export function normalizeBookingText(text: string): string {
  let out = text.normalize("NFKC")
    .replace(/[०-९૦-૯]/g, (d) => String(d.charCodeAt(0) - (d >= "૦" ? 0x0ae6 : 0x0966)));
  for (const [pattern, english] of scriptWords) out = out.replace(pattern, english);
  return out.trim();
}

// --- Date ---------------------------------------------------------------------
const weekdays = ["sunday|ravivar|raviwar|ravivaar|itvar|itwar|itvaar|itwaar", "monday|mon|som[vw]a{1,2}r", "tuesday|tues|tue|mangal[vw]a{1,2}r",
  "wednesday|wed|budh[vw]a{1,2}r", "thursday|thurs|thur|thu|guru[vw]a{1,2}r|veer[vw]a{1,2}r|bruhaspati[vw]a{1,2}r|brahaspati[vw]a{1,2}r",
  "friday|fri|shukra?[vw]a{1,2}r", "saturday|shani[vw]a{1,2}r"];
const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const dayWord = "(?:aaj|aaje|kal|kaal|kale|kaale|parso|parson|parme|today|yesterday|tomorrow|" + weekdays.join("|") + ")";
// "fever since Monday", "kal se bukhar hai" describe the illness, not the visit.
const illnessTime = new RegExp("\\b(?:since|from)\\s+(?:last\\s+)?" + dayWord + "(?:\\s+(?:night|morning|evening))?\\b"
  + "|\\b" + dayWord + "\\s+(?:(?:raat|night|subah|morning|shaam|sham|evening)\\s+)?se\\b"
  + "|\\b(?:last|pichle|pichhle|gaye|gaya)\\s+" + dayWord + "\\b", "g");

export function parseNaturalDate(text: string) {
  const norm = normalizeBookingText(text).toLowerCase().replace(illnessTime, " ");
  const today = getISTDateParts();
  const now = new Date(today.dateStr + "T00:00:00Z");
  function date(year: number, month: number, day: number) {
    const dateObj = new Date(Date.UTC(year, month - 1, day));
    if (dateObj.getUTCFullYear() !== year || dateObj.getUTCMonth() + 1 !== month || dateObj.getUTCDate() !== day) return null;
    const dateStr = dateObj.toISOString().slice(0, 10);
    return { dateObj, dateStr, displayDate: formatDisplayDate(dateStr) };
  }
  function offset(days: number) {
    const d = new Date(now.getTime() + days * 86400000);
    return date(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }

  const explicit = norm.match(/\b(\d{4}|\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{1,2})\b/);
  if (explicit) {
    const [, a = "", , b, c = ""] = explicit;
    if (a.length === 4 && c.length <= 2) return date(+a, Number(b), +c);
    if (c.length === 4 && a.length <= 2) return date(+c, Number(b), +a);
    return a.length <= 2 && c.length === 2 ? date(2000 + Number(c), Number(b), +a) : null;
  }
  // "28/12" or "28-12". "10-12 baje" is a time, and "BP 140/90" or "5/10" is not a nearby date.
  const short = norm.match(/(?<![\d/.-])(\d{1,2})([/-])(\d{1,2})(?![\d/-]|\s*(?:am|pm|baje|vage|vagye|se\b))/);
  if (short && (short[2] === "/" || Number(short[1]) > 12)) {
    const [, d, , m] = short;
    const candidate = [today.year, today.year + 1].map(y => date(y, Number(m), Number(d))).find(x => x && x.dateStr >= today.dateStr);
    if (candidate && candidate.dateObj.getTime() - now.getTime() <= 45 * 86400000) return candidate;
  }
  if (/\b(yesterday|beeta kal|beete kal|gaya kal)\b/.test(norm)) return offset(-1);
  if (/\b(parso|parson|parme|param divse|day after tomorrow|day after tommorow|overmorrow)\b/.test(norm)) return offset(2);
  const after = norm.match(/\b(?:in\s+([1-9])\s+days?|([1-9])\s+(?:din|divas)\s+(?:baad|bad|pachi|pachhi))\b/);
  if (after) return offset(Number(after[1] || after[2]));
  if (/\b(kal|kaal|kaale|kale|tomorrow|tommorow|tomorow|tommorrow|tmrw|tmr)\b/.test(norm)) {
    // "kal bukhar tha" means yesterday.
    return /\bka{1,2}le?\b.*\b(?:tha|thi|hua|hui|gaya|gayi|hatu|hato)\b/.test(norm) ? null : offset(1);
  }
  if (/\b(aaj|aaje|today)\b/.test(norm)) return offset(0);

  const month = norm.match(/\b(?:(\d{1,2})(?:st|nd|rd|th)?\s+)?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+(\d{1,2})(?:st|nd|rd|th)?\b)?(?:,?\s+(\d{4}))?\b/);
  if (month?.[2] && (month[1] || month[3])) {
    const m = months.indexOf(month[2].slice(0, 3)) + 1;
    return date(Number(month[4]) || today.year + Number(m === 1 && today.month === 12), m, Number(month[1] || month[3]));
  }
  const day = norm.match(/\b(\d{1,2})\s*(?:tarikh|tareekh|taarikh|tarik|ko|th|st|nd|rd)\b/);
  if (day) {
    const m = today.month + Number(Number(day[1]) < today.day);
    return date(today.year + Number(m > 12), m > 12 ? 1 : m, Number(day[1]));
  }
  const alone = norm.match(/^(?:on |next |this )?(sat|sun)$/)?.[1];
  const index = alone ? (alone === "sun" ? 0 : 6) : weekdays.findIndex((names) => new RegExp("\\b(?:" + names + ")\\b").test(norm));
  if (index < 0) return null;
  const delta = (index - now.getUTCDay() + 7) % 7;
  return offset(delta || (/\b(?:next|agle|aavta)\b/.test(norm) ? 7 : 0));
}

export function formatDisplayDate(value: string | Date | undefined): string {
  if (!value) return "";
  const key = typeof value === "string" ? value : getISTDateParts(value).dateStr;
  return key.replace(/^(\d{4})-(\d\d)-(\d\d)$/, "$3/$2/$1");
}

// --- Time ---------------------------------------------------------------------
const am = "subah|morning|savare|savar|saware|sawere";
const noon = "dopahar|dopehar|afternoon|bapore|bapor|dupahar";
const pm = "sham|shaam|evening|sanje|saanje|saanj|night|raat|rat|ratre|raate|tonight";
const suffix = "a\\.?m\\b\\.?|p\\.?m\\b\\.?|baje|bajey|bje|bajhe|vage|vagye|vagya|vaage|o'?\\s?clock";

/** `inferred` is true when the patient did not say AM or PM, so the clinic's hours may decide it. */
export function parseTimeSlot(text: string): { slot: string; inferred: boolean } | null {
  const norm = normalizeBookingText(text).toLowerCase()
    .replace(/\bgood\s+(?:morning|afternoon|evening|night)\b|\bshubh\s+\w+\b/g, " ").replace(illnessTime, " ")
    .replace(/\b(?:raat|night|subah|morning)\s+(?:se|bhar)\b|\bevery (?:morning|night|evening)\b/g, " ")
    // Dates and ages must not be read as a time.
    .replace(/\b\d{1,4}[/-]\d{1,2}[/-]\d{1,4}\b|\b\d{1,2}\s*(?:tarikh|tareekh|th|st|nd|rd)\b/g, " ")
    .replace(/\b(?:age|umar|umra|vay)\s*(?:is|hai|:|=)?\s*\d{1,3}\b/g, " ")
    .replace(/\b(?:half past)\s+(\d{1,2})\b/g, "$1:30").replace(/\bquarter past\s+(\d{1,2})\b/g, "$1:15")
    .replace(/\b(?:saade|sade|sadhe|saadhe|sada|saada)\s+(\d{1,2})\b/g, "$1:30").replace(/\b(?:sava|sawa)\s+(\d{1,2})\b/g, "$1:15")
    .replace(/\b(?:paune|pone|pona)\s+(\d{1,2})\b/g, (_, h) => (Number(h) === 1 ? 12 : Number(h) - 1) + ":45");
  const isAm = new RegExp("\\b(?:" + am + ")\\b").test(norm), isNoon = new RegExp("\\b(?:" + noon + ")\\b").test(norm),
    isPm = new RegExp("\\b(?:" + pm + ")\\b").test(norm);
  const clock = (hour: string, minute = "00", said = "") => {
    const h = Number(hour);
    if (h > 12 || h < 1) return h < 24 ? { slot: hour.padStart(2, "0") + ":" + minute, inferred: false } : null;
    const spoken = /^[ap]/.test(said) ? said[0]!.toUpperCase() + "M"
      : isAm && !isPm ? "AM" : isNoon ? (h === 11 ? "AM" : "PM") : isPm ? (h === 12 ? "AM" : "PM") : "";
    const period = spoken || (h <= 8 || h === 12 ? "PM" : "AM");
    return { slot: String(h).padStart(2, "0") + ":" + minute.padStart(2, "0") + " " + period, inferred: !spoken };
  };
  // "9 to 12 baje", "10-12 am": the visit starts at the first number.
  const range = norm.match(new RegExp("(?<![\\d:/.])(\\d{1,2})(?::([0-5]\\d))?\\s*(?:-|–|to|se)\\s*(\\d{1,2})(?::[0-5]\\d)?\\s*(?:" + suffix + ")"));
  if (range?.[1] && Number(range[1]) <= 12 && Number(range[3]) <= 12) return clock(range[1], range[2]);
  const said = norm.match(new RegExp("(?<![\\d:/.])(\\d{1,2})(?:\\s?[:.]\\s?([0-5]\\d))?\\s*(" + suffix + ")"));
  if (said?.[1]) return clock(said[1], said[2], said[3]);
  const digital = norm.match(/(?<![\d:/.])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/);
  if (digital?.[1]) return clock(digital[1], digital[2]);
  const spokenHour = norm.match(new RegExp("\\b(?:at|around|by|" + am + "|" + noon + "|" + pm + ")\\s+(?:ko\\s+)?(\\d{1,2})\\b(?![./:-]\\d|\\s*(?:din|days?|saal|years?|yrs?|months?|mahine|weeks?|%))"))
    ?? norm.match(new RegExp("(?<![\\d:/.])(\\d{1,2})\\s+(?:ko\\s+)?(?:" + am + "|" + noon + "|" + pm + ")\\b"));
  if (spokenHour?.[1] && Number(spokenHour[1]) >= 1 && Number(spokenHour[1]) <= 12) return clock(spokenHour[1]);
  if (/\b(?:any ?time|any slot|kabhi bhi|koi bhi (?:time|slot|samay)|kisi bhi (?:time|samay)|first slot|earliest|pehla slot|game tyare|gme tyare)\b/.test(norm)) return { slot: "Any time", inferred: false };
  const period = isAm ? "Morning" : isNoon ? "Afternoon" : isPm ? "Evening" : /\bregular consultation\b/.test(norm) ? "Regular Consultation" : null;
  return period ? { slot: period, inferred: false } : null;
}
export const extractTimeSlot = (text: string): string | null => parseTimeSlot(text)?.slot ?? null;

export function flipMeridiem(slot: string) {
  return slot.replace(/ (AM|PM)$/, (_, p) => (p === "AM" ? " PM" : " AM"));
}

// --- Mobile number --------------------------------------------------------------
export const mobilePattern = /(?<![\d+])(?:(?:\+?91|0)[ -]?)?([6-9]\d{4}[ -]?\d{5}|[6-9]\d{3}[ -]\d{3}[ -]\d{3}|[6-9]\d{2}[ -]\d{3}[ -]\d{4}|[6-9]\d(?:[ -]\d\d){4}|[6-9]\d[ -]\d{4}[ -]\d{4})(?!\d)/g;
export function mobileNumbers(text: string): string[] {
  return [...new Set([...normalizeBookingText(text).matchAll(mobilePattern)].map(m => m[1]!.replace(/\D/g, "")))];
}
export function extractPhoneNumber(text: string): string | null {
  const phones = mobileNumbers(text);
  return phones.length === 1 ? phones[0]! : null;
}

// --- Name -------------------------------------------------------------------------
export const nameLabel = /\b(?:name|naam|nam|patient\s*name|patient\s*naam|maru\s+nam)\b\s*[:=-]?\s*(?:(?:is|hai|che|chhe|to)\s+)?/i;
const notInNames = /\b(?:i|me|you|my|want|need|change|how|what|where|why|can|it|any|when|would|tell|could|who|which|details|show|wrong|again|help|kya|kab|nahi|nahin|nathi|kaise|kar|karo|do|karna|karni|update|edit|please|plz|pls|correct|instead|yes|no|not|okay|ok|haa|haan|ha|na|sure|confirm|cancel\w*|reschedul\w*|postpone|book|booking|appointment|consultation|routine|checkup|follow|visit|doctor|dr|clinic|hospital|slot|fees?|available|time|date|age|name|patient|problem|pain|fever|cough|cold|bp|dard|rash|acne|bukhar|heart|skin|issue|hello|hi|hey|thanks|thank|hai|hain|mujhe|muje|mane|chahiye|joiye|kardo|subah|shaam|baje|kal|aaj|ho|raha|rahi|rahe|hota|hoti|hua|hui|lagta|lagti|lag|kuch|bahut|koi|wala|wali|specialist|surgeon|status|address|timing|open|closed|parking|insurance|today|tomorrow|same|se|mein|the|this|that|are|does|there|have|has|will|kitna|kitni|kitne|kaun|kon|kaha|kahan|shu|ketla|ketli|kyare|kem|aur|ane|bhi|theek|thik|good|bad|sir|madam|dono|donon|both|banne|sabhi)\b|अपॉइंटमेंट|એપોઇન્ટમેન્ટ|બુક|बुक|हाँ|हां|હા|नहीं|નથી|मुझे|મને|डॉक्टर|ડોક્ટર|ડૉક્ટર|क्या|શું/i;
export function extractPatientName(text: string, doctorName?: string, clinicName?: string): string | null {
  const norm = normalizeBookingText(text);
  const label = norm.match(nameLabel);
  const after = label ? norm.slice(label.index! + label[0].length) : norm;
  const candidate = after
    .split(/[,;:!?\n\d+]|\b(?:age|umar|umra|years?|months?|mobile|phone|number|contact|date|time|reason|for|has|with|aur|and|ane|tomorrow|today|kal|aaj|parso|morning|evening|afternoon)\b/i)[0]!
    .trim().replace(/^(?:(?:patient|mr|mrs|ms|shri|smt|my|mera|meri|maru|is|i am|i'm|this is|myself|main|hu)\.?\s+)+/i, "")
    .replace(/\s+(?:ke liye|ne mate|mate|hai|he|ji|chhe|che|ka|ki|ko|is|has|aged|hu|hoon|hun|chu|chhu|here|speaking)$/i, "").trim();
  if (!candidate || candidate.length < 2 || candidate.length > 64 || !/^\p{L}[\p{L}\p{M}.'’ -]*$/u.test(candidate)) return null;
  if (notInNames.test(candidate)) return null;
  const request = visitRequest(candidate);
  // Gala, Jalan, Patel or Modi are surnames; "sir dard" or "cardiologist" are not.
  if (request.reason || request.emergency || (!label && isMedicalPhrase(candidate)) || parseNaturalDate(candidate) || parseTimeSlot(candidate)) return null;
  if ([doctorName?.replace(/^Dr\.?\s+/i, ""), clinicName].some(n => !label && n?.toLowerCase() === candidate.toLowerCase())) return null;
  const parts = candidate.split(/\s+/);
  return parts.length <= (label ? 6 : 4) ? parts.map(p => p[0]!.toUpperCase() + p.slice(1)).join(" ") : null;
}

// --- Age --------------------------------------------------------------------------
const yearUnit = "(?:years?|yrs?|yr|saal|sal|varsh|varas|baras)";
const notBeforeAge = /(?:^|\s)(?:at|by|around|on|no|number|token|slot|flat|house|plot|room|sector|block|ward|since|for|last|bp|temp|temperature|rs|fees?|to|se|till|before|after|id|weight|vajan|height|spo2|oxygen|pulse)$/i;
/** Age in completed years, plus the exact words for babies ("6 months"), whose years are 0. */
export function parsePatientAge(text: string): { years: number; text?: string } | null {
  const norm = normalizeBookingText(text).toLowerCase().replace(mobilePattern, " , ");
  const label = "\\b(?:age|aged|umar|umra|umer|aayu|vay)\\s*(?:(?:is|hai|che|chhe|to|:|=)\\s*)*";
  if (new RegExp(label + "-|\\d\\.\\d+\\s*" + yearUnit).test(norm)) return null;
  const units = "(days?|din|divas|weeks?|hafte|months?|mahine|mahina|mahino|mahin|maah)";
  const inYears = (raw?: string) => { const years = Number(raw); return raw && years >= 1 && years <= 120 ? { years } : null; };
  const asBaby = (match: RegExpMatchArray) => {
    const n = Number(match[1]), unit = match[2]!;
    const perYear = /^d/.test(unit) ? 365 : /^[wh]/.test(unit) ? 52 : 12;
    const years = Math.floor(n / perYear);
    if (n < 1 || years > 5) return null;
    return years ? { years } : { years: 0, text: n + (perYear === 12 ? " month" : perYear === 52 ? " week" : " day") + (n > 1 ? "s" : "") };
  };
  // 1. The patient wrote "age" next to the number.
  const labeledBaby = norm.match(new RegExp(label + "(\\d{1,3})\\s*" + units + "\\b"));
  if (labeledBaby) return asBaby(labeledBaby);
  const labeled = norm.match(new RegExp(label + "(\\d{1,3})\\b(?![.\\/-]\\d)"))?.[1];
  if (labeled) return inYears(labeled);
  // 2. "6 months old", "2 mahine ka baccha", but not "rash 6 months old".
  const old = norm.match(new RegExp("\\b(\\d{1,3})\\s*-?" + units + "\\s*(?:old|(?:ka|ki|ke|nu|no|ni)\\s+(?:hai|he|che|chhe|bac+h\\w*|bab\\w*|balak|beta|beti|child|infant|chhokr\\w*))\\b"));
  if (old && !visitRequest(norm.slice(0, old.index).split(/[,;\n]/).at(-1)!).reason) return asBaby(old);
  const inYearUnits = norm.match(new RegExp("(?<![\\d.-])\\b(\\d{1,3})\\s*" + yearUnit + "\\b(?!\\s*(?:se|ago|pehle|pahela|thi|experience))"))?.[1];
  if (inYearUnits) return inYears(inYearUnits);
  // 3. A bare number in its own part: "Rahul Mehta, 34, 98...".
  const parts = norm.split(/[,;\n]/).map(part => part.trim());
  for (const part of parts) {
    const bare = part.match(/^(.*?)\s*(?<![\d./:-])(\d{1,3})$/);
    if (!bare) continue;
    const lead = (bare[1] || "").trim();
    // "fever 102", "sugar 300", "at 11" and "28 tarikh" are not ages.
    if (lead && (notBeforeAge.test(lead) || visitRequest(lead).reason || isMedicalPhrase(lead.split(/\s+/).at(-1)!) || !/^[\p{L}\p{M} .'’:-]+$/u.test(lead))) continue;
    return inYears(bare[2]);
  }
  // 4. "Aarav Shah, 9 months, 98..." is a baby. "fever, 3 days" is how long the problem has lasted.
  const child = /\b(?:baby|newborn|new born|infant|child|bac+h\w*|balak|navjat|shishu)\b/.test(norm);
  for (const [i, part] of parts.entries()) {
    const span = part.match(new RegExp("^(\\d{1,3})\\s*" + units + "$"));
    if (!span || (!child && !/^m/.test(span[2]!)) || (i && visitRequest(parts[i - 1]!).reason)) continue;
    return asBaby(span);
  }
  return null;
}
export const extractPatientAge = (text: string): number | null => parsePatientAge(text)?.years ?? null;

// --- Yes, no and intent -------------------------------------------------------------
const set = (list: string) => new Set(list.split(/\s+/).filter(Boolean));
const yesWords = set("yes yep yeah yup ya y haa ha haan han hanji haanji hanjii ji sure ok okay okey theek thik thek sahi barabar barobar confirm confirmed confirmed! confirmd conform book done bilkul chalega chalse saru saaru correct right proceed agree agreed perfect chokkas ahead kardo kardijiye karido kardejo final pakka definitely absolutely हाँ हां जी ठीक सही बिल्कुल कन्फर्म कंफर्म पक्का बुक હા હાજી જી બરાબર સાચું સારું કન્ફર્મ બુક ચોક્કસ 👍 ✅ 👌");
const yesFillers = set("it please pls plz the my this an appointment booking slot kar karo do de dijiye dijie dena kijiye karein karen kare kari karvi karva aapo apo nakho hai he h hain che chhe ho all is to go now thanks thank you sir madam mam bhai everything details sab sabhi badhu ab abhi good great fine that jaye jaaye aa yeh ye mera meri mari maru looks i am want कर दो दीजिए करो करें है हैं अपॉइंटमेंट કરો કરી દો છે એપોઇન્ટમેન્ટ આપો");
const bookWords = set("book बुक બુક");
const visitNouns = set("appointment booking slot अपॉइंटमेंट એપોઇન્ટમેન્ટ");
const newRequestWords = set("i am want to an a new need");
const yesPhrases = /^(?:kar do|kar de|kar dijiye|kari do|go for it|looks good|all good)$/;
const noWords = set("no nope nahi nahin nai na nako cancel cancelled abort stop nathi mat rehne rehn rehva dont not skip chodo chhodo नहीं नही ना रद्द मत रहने રદ ના નથી નહીં");
const noFillers = set("karo kar do kardo karna karni karvu karvi karein karen karvanu hai he h the my this appointment booking book please pls plz thanks thank you de dena it i want to chahiye chaiye joiye joitu abhi now ab mujhe muje mare mane ji sir madam mera meri mari t don jane jaane need any more करो करना करनी है दो चाहिए अभी मुझे अपॉइंटमेंट करें કરો કરવી કરવું છે જોઈએ એપોઇન્ટમેન્ટ");
const tokensOf = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[’']/g, "")
  .replace(/[🏻-🏿]/gu, "").replace(/([👍✅👌])/gu, " $1 ").replace(/[^\p{L}\p{M}\p{N}👍✅👌]+/gu, " ").trim()
  .replace(/([a-z])\1{2,}/g, "$1$1").split(" ").filter(Boolean)
  // "yess", "okk", "haaaan"
  .map(t => yesWords.has(t) || noWords.has(t) || yesFillers.has(t) || noFillers.has(t) ? t : t.replace(/([a-z])\1+$/, "$1").replace(/^ha{2,}n/, "haan"));

export function isPositiveConfirmation(text: string): boolean {
  if (/[?？]/.test(text)) return false;
  const tokens = tokensOf(text);
  if (!tokens.length || tokens.length > 9) return false;
  if (yesPhrases.test(tokens.join(" "))) return true;
  if (!tokens.some(t => yesWords.has(t)) || !tokens.every(t => yesWords.has(t) || yesFillers.has(t))) return false;
  if (tokens.some(t => yesWords.has(t) && !bookWords.has(t))) return true;
  // Only "book" is left: "book it" answers us, "I want to book an appointment" is a new request.
  return !tokens.some(t => newRequestWords.has(t)) && !tokens.every(t => bookWords.has(t) || visitNouns.has(t));
}

/** "Yes" to a question that is not about booking. */
export const isPlainYes = (text: string) =>
  isPositiveConfirmation(text) && !tokensOf(text).some(t => bookWords.has(t) || visitNouns.has(t) || newRequestWords.has(t));

const cancelWords = set("cancel रद्द कैंसल कैंसिल રદ કેન્સલ radd");
/** Consent to "Do you want to cancel this appointment?": "yes", "haan cancel kar do" or "cancel it", but never a message about booking. */
export function isCancelConsent(text: string): boolean {
  if (isPlainYes(text)) return true;
  if (/[?？]/.test(text)) return false;
  const tokens = tokensOf(text);
  return tokens.length > 1 && tokens.length <= 9 && tokens.some(t => cancelWords.has(t))
    && tokens.every(t => cancelWords.has(t) || (!bookWords.has(t) && (yesWords.has(t) || yesFillers.has(t) || (noFillers.has(t) && !newRequestWords.has(t)))));
}

export function isCancellation(text: string): boolean {
  if (/[?？]/.test(text)) return false;
  const tokens = tokensOf(text);
  return tokens.length > 0 && tokens.length <= 9 && tokens.some(t => noWords.has(t)) && tokens.every(t => noWords.has(t) || noFillers.has(t));
}

const visitWord = "(?:appointments?|apointments?|appoinments?|appointmant|appointmnt|appt|booking|mulakat|mulaqat)";
/** Changing an appointment that already exists. A draft in progress is handled separately. */
export function changeIntent(text: string): "CANCEL" | "RESCHEDULE" | null {
  const norm = normalizeBookingText(text).toLowerCase();
  if (/\b(?:fees?|charges?|policy|refund)\b/.test(norm)) return null;
  const about = new RegExp("\\b" + visitWord + "\\b|\\bdz-?[a-z0-9]{4}|अपॉइंटमेंट|अपॉइन्टमेंट|એપોઇન્ટમેન્ટ").test(norm);
  if (/\b(?:reschedule|re schedule|rescheduling|postpone|prepone)\b|रीशेड्यूल|રીશેડ્યુલ/.test(norm)) return "RESCHEDULE";
  if (!about) return null;
  if (/\b(?:date|time|slot|day|tarikh|samay)\b.*\b(?:change|badal\w*|shift|move|aage|pichhe)\b|\b(?:change|badal\w*|shift|move)\b.*\b(?:date|time|slot|day|tarikh|samay|appointment)\b|\bappointment (?:change|badal\w*|shift)\b/.test(norm)) return "RESCHEDULE";
  return /\b(?:cancel|cancell?ation|cancelled|radd?)\b|रद्द|कैंसिल|कैंसल|રદ|કેન્સલ/.test(norm) && !/\b(?:was|is|kyu|kyun|why|status)\b/.test(norm) ? "CANCEL" : null;
}

export function isBookingIntent(text: string): boolean {
  const norm = normalizeBookingText(text).toLowerCase().replace(/[’']/g, "'");
  if (isCancellation(norm) || changeIntent(norm) || /\b(don't|dont|do not|cancel|mat karo|nahi karni|nahi karna|nathi karvi)\b/.test(norm)) return false;
  const howToBook = new RegExp("\\bhow (?:can i |do i |to |can we )(?:book|get|take|make)|\\b" + visitWord + "\\s+(?:kaise|kem)\\b|\\bkaise\\b.*\\b(?:book|" + visitWord + ")\\b").test(norm);
  // Questions about the visit (fees, policy, status) are not requests for one.
  if (!howToBook && /\b(kyu|kyun|why|kaise|how|baat|fees?|charges?|cost|timings?|samay|kahan|kaha|address|required|necessary|zaruri|jaruri|zaroori|compulsory|without|bina|walk ?in|status|track|id|policy|refund|kitne baje|kab hai)\b/.test(norm)) return false;
  return howToBook || [
    new RegExp("\\b" + visitWord + "\\b.*\\b(?:book|chahiye|chaiye|chahie|chahiyen|leni|lena|le|levi|leva|levu|karva\\w*|karwa\\w*|kara\\w*|karni|karna|karvi|karein|kar|kari|kardo|karo|mil\\w*|mal\\w*|schedule|joiye|joie|joiya|joitu|jove|jovi|de|dedo|dena|dijiye|aapo|fix|please|pls|for|with|tomorrow|today|kal|aaj|aaje|kaale|parso|on|at)\\b"),
    new RegExp("\\b(?:ke liye|mate|for)\\s+(?:an? )?(?:ek )?" + visitWord + "\\b"),
    new RegExp("\\b(?:book|schedule|make|get|take|fix|arrange|need|want|give|set|new|another|require)\\b.{0,24}\\b" + visitWord + "\\b"),
    /\bbook\b.{0,20}\b(?:slot|visit|consultation|opd|kardo|kar do|karna|karni|karvi|karo|me|now|doctor)\b|\b(?:slot|opd|visit|doctor|number)\s+book\b/,
    /\b(?:doctor|dr|docter|daktar|daaktar)(?:\s+\p{L}+){0,2}\s+(?:ko|ne|se|sathe|saathe|ke paas|pase)\s+(?:dikha\w*|batav\w*|mil\w*|mal\w*|consult\w*)\b/u,
    /\b(?:dikhana|dikhane|dikhwana|batavvu|batavva|batavu)\s+(?:hai|he|che|chhe|tha|chahta|chahti)\b|\b(?:milna|malvu)\s+(?:hai|chahta|chahti|tha|thi|che|chhe)\b/,
    /\b(?:number|nambar|nom)\s+(?:laga\w*|lagva\w*|nondha\w*|likh\w*)\b/,
    /\b(?:want|need|like|wish)\s+to\s+(?:see|visit|consult|meet)\b|\bconsult\s+(?:karna|karvu|karvanu)\b|\bsee\s+(?:the|a)\s+doctor\b/,
    /\b(?:checkup|check up)\s+(?:karwana|karvana|karana|karvavu|karavvu)\b|\bslot\s+(?:chahiye|book|joiye)\b/,
    /(?:अपॉइंटमेंट|अपॉइन्टमेंट|अपोइंटमेंट|નંબર|नंबर|એપોઇન્ટમેન્ટ|એપોઈન્ટમેન્ટ|મુલાકાત)\s*(?:बुक|लेना|लेनी|चाहिए|करना|करनी|लगाना|દેખાડવું|બુક|લેવી|જોઈએ|કરવી|નોંધાવવી|મળશે|मिलेगा|मिलेगी)|डॉक्टर को दिखाना|ડોક્ટરને બતાવવું/u,
  ].some(pattern => pattern.test(norm))
    || new RegExp("^(?:" + visitWord + "|book|" + visitWord + " (?:book|booking)|book " + visitWord + "|अपॉइंटमेंट|એપોઇન્ટમેન્ટ)$").test(words(norm));
}

// --- Questions about the clinic ---------------------------------------------------------
export const faqPatterns = {
  fees: /\b(fees?|charges?|kitne paise|ketla paisa|ketla rupiya|kitna paisa|kitna lagega|cost|price|paisa)\b|फीस|शुल्क|कितने पैसे|ફી|ચાર્જ/i,
  hours: /\b(timings?|samay|hours|schedule|opening|closing|opens?|closes?|closed|khula|khuli|khule|khulta|khulti|khulega|khulse|khullu|khulu|chhutti|chutti|raja|holiday|weekly off|kab (?:tak )?(?:baith\w*|aat\w*|aay\w*|mil\w*|rehte|hote|hai doctor)|(?:kitne|kitna|ketla) (?:baje|vage|vagye)|kyare (?:aav\w*|bes\w*|mal\w*|khul\w*)|what time|when (?:is|does|will|do|can)|(?:clinic|hospital|sunday|day|ravivar\w*|somvar|opd)\s+(?:ko\s+)?(?:band|bandh|chalu|on))\b|समय|कब (?:मिल|बैठ|आ|खुल)|खुला|बंद रहत|સમય|ક્યારે (?:મળ|બેસ|આવ|ખુલ)|ખુલ્લું|ખૂલ/i,
  address: /\b(kaha[n]? (?:hai|he|par)|(?:clinic|hospital|dawakhana) (?:kaha[n]?|kya|kyan)|kya aavyu|kyan aavel\w*|address|location|located|pata|sarnamu|directions?|map|kaise (?:aana|pahuch\w*)|landmark|near(?:est|by)?)\b|कहाँ है|कहां है|पता |पता$|ક્યાં છે|સરનામું/i,
  contact: /\b(contact|whats ?app|helpline|(?:call|phone|mobile|clinic|hospital|reception|doctor|calling|landline)\s+(?:ka |ke |no |nu |na )?(?:number|nambar|no)|number (?:do|dedo|de do|dijiye|batao|aapo|send|kya hai|shu che)|call kar\w*)\b|संपर्क|फोन नंबर|नंबर दो|નંબર આપો|સંપર્ક|ફોન નંબર/i,
  email: /\be-?mail\b|ईमेल|ઇમેલ/i,
  gender: /\b(lady doctor|ladies doctor|female doctor|male doctor|gents doctor|mahila doctor|gender|(?:is|are) (?:the |dr\.? \w+ |doctor )*(?:a )?(?:female|male|lady|woman|man)|(?:female|male|lady|ladies|gents|mahila|woman|women) (?!(?:infertility|fertility|pattern|sexual|patients?|problems?)\b)(?:\w+ ){0,2}?(?:doctors?|specialists?|surgeons?|physicians?|dentists?|\w+(?:ologist|iatrist|ician|opath)s?))\b|लेडी डॉक्टर|महिला डॉक्टर|લેડી ડોક્ટર|મહિલા ડોક્ટર/i,
  profile: /\b(about|profile|details|speciali[sz]ation|specialty|speciality|specialties|kin chij ke|kis chij ke|kiske doctor|kaunse doctor|konse doctor|what kind of doctor|what doctor|specialists?|kya ilaj|kiska ilaj|kaun hai|kon hai|kon che|who is|kya karte hai|degree|qualifications?|credentials|experienced?|anubhav|kisme expert|padhai|study)\b|विशेषज्ञ|योग्यता|अनुभव|નિષ્ણાત|લાયકાત|અનુભવ/i,
};
export type FaqTopic = keyof typeof faqPatterns;
export const faqTopics = (text: string) => (Object.keys(faqPatterns) as FaqTopic[]).filter(topic => faqPatterns[topic].test(text));
export const isDoctorInfoOrFaqQuery = (text: string): boolean => faqTopics(text).length > 0;

export const isQuestion = (text: string) => /[?？]|\b(?:kya|kyaa|kab|kaha|kahan|kitna|kitne|kitni|kaun|kon|kaunsa|kaise|shu|kyare|ketla|ketli|kyan|what|when|where|who|which|how|why|is there|are there|do you|does|can i|can you|could|will|available|milega|milegi|hoga|hogi|chalega|malse|batao|bataiye)\b|क्या|कब|कहाँ|कितन|कौन|શું|ક્યારે|ક્યાં|કેટલ|કોણ/i.test(text);

// General-knowledge and chit-chat subjects, limited to phrases that a patient
// would not use about a visit. Names such as Modi or Sachin are common surnames.
const offTopic = [
  /\b(?:elon|alon)\s*musk\b|\bbill\s*gates\b|\bsteve\s*jobs\b|\bzuckerberg\b|\bjeff\s*bezos\b|\bnarendra\s*modi\b|\brahul\s*gandhi\b|\bdonald\s*trump\b|\bputin\b|\bvirat\s*kohli\b|\bms\s*dhoni\b|\bshah\s*rukh\b|\bsalman\s*khan\b/i,
  /\b(?:spacex|tesla|twitter|instagram|facebook|bitcoin|crypto|share market|stock market)\b/i,
  /\b(?:mausam|weather|barish|forecast|recipe|cricket(?:er)?s?|footballer|world\s*cup|ipl|movie|film|cinema|gana suna\w*|song|javascript|python|programming|coding|joke|chutkula|shayari|kahani|homework|election|horoscope|rashifal)\b/i,
  /\b(?:capital of|prime minister|president of|rajdhani|who invented|who won)\b/i,
  /\bwrite (?:a |an |me )?(?:poem|essay|story|code|letter|email)\b|\btranslate\b|\bignore (?:all |the |your )?(?:previous|above|instructions?)\b|\bsystem prompt\b/i,
];
export const isPublicOffTopic = (text: string) => offTopic.some(pattern => pattern.test(text));

const reasonLabel = /\b(?:reason|complaint|symptoms?|wajah|karan)\b\s*(?:(?:is|hai|che|chhe)\b\s*(?:[:=-]\s*)?|[:=-]\s*)(?=\p{L}{3})/iu;
/** "reason: vaccination": what follows is the reason, even when it is a single word. */
export const labelsReason = (text: string) => reasonLabel.test(normalizeBookingText(text)) && !nameLabel.test(normalizeBookingText(text));
/** Text the patient gave as the complaint, without booking words, labels and personal details. */
export function complaintText(text: string): string {
  return normalizeBookingText(text).replace(mobilePattern, " ")
    .replace(new RegExp("^.*?" + reasonLabel.source, "iu"), "")
    .replace(/^.*\b(?:reason|problem|takleef|taklif|complaint|symptoms?|issue|karan|wajah)\b\s*(?:(?:is|hai|che|chhe)\b)?\s*[:=-]\s*/i, "")
    .replace(/\s+/g, " ").trim().slice(0, 160);
}
