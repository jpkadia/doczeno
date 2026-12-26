// cd backend && node --require tsx/cjs --test tests/chatbot-phrases.unit.ts
// What real patients type, in English, Hinglish, Gujlish, Hindi and Gujarati. No server, network or database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MEDICAL_SPECIALIZATIONS } from "../src/constants/healthcare";
import { departmentOf, emergencyKind, freeTextReason, matchesReason, rankDoctors, storedReason, visitRequest } from "../src/services/chatbot-specialty";

// complaint | a doctor who sees it | a doctor who clearly does not
const complaints = `
fever|General Physician|Dentistry
mujhe bukhar hai 2 din se|General Medicine (Internal Medicine)|Cardiology
viral fever|Family Medicine|Dermatology
badan dard|General Physician|Dentistry
ulti ho rahi hai|General Physician|Orthopedics
loose motion|Gastroenterology|Neurology
bukhar aur sir dard|General Physician|Dermatology
fever and headache|General Physician|Urology
high BP|General Physician|Dermatology
bp checkup|Cardiology|Dentistry
sugar ki problem|General Physician|ENT
diabetes|Endocrinology & Diabetology|Dentistry
thyroid|Endocrinology & Diabetology|Orthopedics
chakkar aa rahe hai|General Physician|Dentistry
pet me dard|General Physician|Cardiology
pet mein bahut dard hai|Gastroenterology & Hepatology|Dermatology
mera pet dukh raha hai|General Physician|Neurology
stomach ache|Gastroenterology|ENT
pain in my stomach|General Physician|Urology
gas ki problem|General Physician|Neurology
kabz|Gastroenterology|Cardiology
sir me dard|Neurology|Cardiology
sar dard|General Physician|Dentistry
migraine|Neurology|Orthopedics
khansi aur bukhar|General Physician|Dermatology
dengue|General Physician|Orthopedics
typhoid|Infectious Diseases|Dermatology
asthma|Pulmonology & Respiratory Medicine|Orthopedics
dama|Pulmonology|Dermatology
fungal infection|Dermatology & Venereology|Cardiology
daad khujli|Dermatology|Neurology
baal jhadna|Dermatology|Cardiology
pimple|Dermatology|General Medicine
safed daag|Dermatology|Cardiology
daant me dard|Dentistry & Maxillofacial Surgery|Cardiology
dant ka dard|Dentistry|General Physician
gum bleeding|Dentistry|Neurology
masude se khoon nikal raha hai|Dentistry|Cardiology
root canal|Dentistry|Dermatology
aankh lal hai|Ophthalmology|Cardiology
chashma number check|Ophthalmology|Dentistry
kaan me dard|ENT (Otolaryngology)|Cardiology
naak band hai|ENT|Orthopedics
gala kharab|ENT|Cardiology
ghutne ka dard|Orthopedics & Joint Replacement|Dermatology
ghutno me bahut dard hota hai|Orthopedics|Cardiology
kamar me dard|Spine Surgery|Cardiology
back pain|Physical Medicine & Rehabilitation (Physiotherapy)|Dentistry
pair me dard|Orthopedics|Dermatology
slip disc|Neurosurgery|Dermatology
sciatica|Pain Management & Palliative Care|Dentistry
gathiya|Rheumatology & Clinical Immunology|Dermatology
period problem|Gynecology & Obstetrics|Orthopedics
pcod|Gynecology|Cardiology
pregnancy checkup|Gynecology & Obstetrics|Orthopedics
safed pani|Gynecology|Dentistry
kidney stone|Urology & Andrology|Dermatology
pathri|Urology|Cardiology
peshab me jalan|Urology|Orthopedics
dialysis|Nephrology|Dermatology
piles|General Surgery|Cardiology
bawasir|General Surgery|Neurology
hernia|General Surgery|Dermatology
anxiety|Psychiatry & Behavioral Sciences|Orthopedics
neend nahi aati|Psychiatry|Dentistry
weight loss|Bariatric & Metabolic Surgery|Dentistry
motapa|Bariatric & Metabolic Surgery|ENT
chest pain|Cardiology|Dermatology
seene me dard|Cardiology|Dentistry
heart pain|Cardiology|Dermatology
heart checkup|Interventional Cardiology|Dermatology
dil ki dhadkan tez hai|Cardiology|Orthopedics
bypass surgery|Cardiothoracic Surgery|Dermatology
sidiya chadhne me saans phoolti hai|Cardiology|Dentistry
child fever|Pediatrics & Neonatology|Dermatology
bacche ko bukhar|Pediatrics|Cardiology
premature baby|Neonatology|Dermatology
undescended testis|Pediatric Surgery|Cardiology
congenital heart disease in children|Pediatric Cardiology|Dermatology
cancer|Medical Oncology|Dermatology
cancer|Surgical Oncology|General Physician
cancer|Radiation Oncology|Cardiology
breast me ganth|Surgical Oncology|Cardiology
tumor|Surgical Oncology|Dentistry
biopsy|Surgical Oncology|Cardiology
radiotherapy|Radiation Oncology|Dermatology
khoon ki kami|Clinical Hematology|Dentistry
thalassemia|Clinical Hematology|Dermatology
varicose veins|Vascular Surgery|Dentistry
burn scar|Plastic & Reconstructive Surgery|Cardiology
gallbladder stone|Surgical Gastroenterology|Cardiology
brain tumor|Neurosurgery|Dermatology
chronic pain|Pain Management & Palliative Care|Dentistry
pre anesthesia checkup|Anesthesiology|Dermatology
post icu care|Critical Care Medicine (ICU)|Dentistry
wound dressing|Emergency Medicine|Neurology
old age problems|Geriatric Medicine|Dentistry
hepatitis b|Infectious Diseases|Dermatology
embolization|Interventional Radiology|Dentistry
pet scan|Nuclear Medicine|Dentistry
blood test|Pathology & Laboratory Medicine|Dentistry
mri scan|Radiology & Imaging|Dentistry
rheumatoid arthritis|Rheumatology & Clinical Immunology|Dentistry
physiotherapy|Physical Medicine & Rehabilitation (Physiotherapy)|Cardiology
tav aave che|General Physician|Dentistry
pet ma dukhavo|Gastroenterology|Cardiology
mathu dukhe che|Neurology|Dermatology
udhras ane shardi|General Physician|Orthopedics
dant ma dukhavo|Dentistry|Cardiology
बुखार|General Physician|Dentistry
मुझे पेट में दर्द है|General Physician|Cardiology
दांत में दर्द|Dentistry|Neurology
घुटनों में दर्द|Orthopedics|Dermatology
सीने में दर्द|Cardiology|Dentistry
खुजली|Dermatology|Cardiology
पथरी|Urology|Cardiology
તાવ|General Physician|Dentistry
પેટમાં દુખાવો|Gastroenterology|Cardiology
દાંતમાં દુખાવો|Dentistry|Neurology
માથાનો દુખાવો|Neurology|Dermatology
કમરમાં દુખાવો|Orthopedics|Cardiology
ખંજવાળ|Dermatology|Cardiology
કેન્સર|Surgical Oncology|Dentistry
old fracture follow up|Orthopedics|Dermatology
stroke follow up|Neurology|Dentistry
father had heart attack last year, need heart checkup|Cardiology|Dermatology
rash without fever|Dermatology|Orthopedics
sir pet me dard hai|Gastroenterology|Neurology
no periods since 2 months|Gynecology|Dentistry
ankh me kuch gir gaya, aankh me jalan|Ophthalmology|Dentistry
muh me chhale|Dentistry|Cardiology
white patches|Dermatology|Cardiology
nas chadh gayi|Orthopedics|Dermatology
bukhar nahi ja raha|General Physician|Dentistry
`.trim().split("\n").map(line => line.split("|"));

test("common complaints are understood and routed to the right kind of doctor", () => {
  const failures: string[] = [];
  for (const [phrase = "", yes, no] of complaints) {
    const { reason, ...rest } = visitRequest(phrase);
    if (!reason) { failures.push(phrase + " -> not understood " + JSON.stringify(rest)); continue; }
    if (!matchesReason(yes, reason)) failures.push(phrase + " -> refused by " + yes + " " + JSON.stringify(reason.conditions));
    if (matchesReason(no, reason)) failures.push(phrase + " -> accepted by " + no + " " + JSON.stringify(reason.conditions));
    // The stored text must route exactly like the original message.
    const stored = storedReason(reason.notes);
    if (!stored || !matchesReason(yes, stored) || matchesReason(no, stored)) failures.push(phrase + " -> stored as " + reason.notes);
  }
  assert.deepEqual(failures, []);
});

test("every specialization offered at onboarding is known and has bookable complaints", () => {
  const reached = new Set<string>();
  for (const [, yes] of complaints) reached.add(departmentOf(yes)!);
  for (const title of MEDICAL_SPECIALIZATIONS) {
    assert.ok(departmentOf(title), title);
    assert.ok(reached.has(departmentOf(title)!), "no phrase covers " + title);
  }
});

test("general visits can be booked with any doctor", () => {
  for (const phrase of ["checkup", "routine checkup", "follow up", "report dikhani hai", "second opinion", "ચેકઅપ"]) {
    const { reason } = visitRequest(phrase);
    assert.ok(reason, phrase);
    assert.ok(matchesReason("Dermatology", reason) && matchesReason("Surgical Oncology", reason), phrase);
    assert.equal(rankDoctors(reason, [{ specialization: "ENT" }]).certain, false);
  }
});

test("urgent messages are never booked", () => {
  for (const phrase of ["severe chest pain", "seene me bahut tez dard ho raha hai", "chest pain and sweating", "chest pain and difficulty breathing",
    "chest pain with left arm pain", "saans nahi aa rahi", "saans lene me taklif", "saans phool rahi hai", "dam ghut raha hai", "breathing problem",
    "khoon beh raha hai", "bleeding not stopping", "behosh ho gaye", "zeher kha liya", "snake bite", "saap ne kata", "lakwa ho gaya",
    "face drooping", "fits aa rahe hai", "daura pad raha hai", "head injury", "sir me chot lagi hai", "accident ho gaya", "gir gaye, haddi toot gayi",
    "heart attack", "pregnant hu aur bleeding ho rahi hai", "khoon ki ulti", "current lag gaya",
    "सांस लेने में तकलीफ", "सीने में बहुत तेज दर्द", "સાપ કરડ્યો", "શ્વાસ લેવામાં તકલીફ"]) {
    assert.equal(emergencyKind(phrase), "URGENT", phrase);
    assert.equal(visitRequest(phrase).reason, undefined, phrase);
  }
  for (const phrase of ["suicide", "I want to die", "marna chahta hu", "jeena nahi chahta", "आत्महत्या", "મરી જવું છે"]) {
    assert.equal(emergencyKind(phrase), "SELF_HARM", phrase);
  }
});

test("past events, insurance and ordinary complaints are not emergencies", () => {
  for (const phrase of ["stroke follow up", "old fracture follow up", "accident insurance accepted?", "chest pain", "food poisoning",
    "my father had a heart attack last year, need heart checkup", "epilepsy", "paralysis physiotherapy", "gum bleeding", "sans", "Sansar Patel",
    "period me bleeding", "chot lagi hai", "name Fitan Shah, age 30", "naam Jaan Mohammad"]) {
    assert.equal(emergencyKind(phrase), null, phrase);
  }
});

test("a denied complaint is not booked, but 'nahi' inside a complaint is", () => {
  for (const phrase of ["not rash", "rash nahi hai", "bukhar nahi hai", "i dont have fever", "તાવ નથી"]) {
    assert.deepEqual([phrase, visitRequest(phrase).unclear], [phrase, true]);
  }
  assert.equal(visitRequest("fever nahi hai, rash hai").reason?.notes, "rash");
  assert.ok(visitRequest("bukhar nahi utar raha").reason);
});

test("greetings, names, questions and bare departments are not complaints", () => {
  for (const phrase of ["hello", "sir", "yes sir", "heart", "earlier", "dermatologist", "Rahul Mehta", "Nisha Gala", "Rahul Jalan", "sir appointment chahiye",
    "tomorrow at 11", "9876543210", "parking hai kya?", "day after tomorrow", "book appointment", "regular consultation", "name Nisha Gala, age 30",
    "fees kitni hai", "clinic kab khulta hai", "28 december", "thank you doctor"]) {
    assert.equal(visitRequest(phrase).reason, undefined, phrase + " " + JSON.stringify(visitRequest(phrase)));
  }
  assert.equal(visitRequest("heart ke doctor kaun hai").department, "Cardiology");
  assert.equal(visitRequest("cancer specialist").department, "Oncology");
  assert.equal(visitRequest("book cardiologist for fever").unclear, true);
});

test("hospital routing prefers the closest specialist and asks when it is not certain", () => {
  const team = ["General Physician", "Cardiology", "Pediatrics", "Dermatology", "Surgical Oncology"].map(specialization => ({ specialization }));
  const route = (phrase: string) => {
    const { doctors, certain } = rankDoctors(visitRequest(phrase).reason!, team);
    return [doctors.map(d => d.specialization).join(), certain];
  };
  assert.deepEqual(route("fever"), ["General Physician", true]);
  assert.deepEqual(route("bacche ko bukhar"), ["Pediatrics", true]);
  assert.deepEqual(route("rash and fever"), ["General Physician", true]);
  assert.deepEqual(route("palpitations"), ["Cardiology", true]);
  assert.deepEqual(route("cancer"), ["Surgical Oncology", true]);
  assert.deepEqual(route("toothache"), ["", false]);
  assert.equal(rankDoctors(visitRequest("rash and toothache").reason!, team).certain, false);
});

test("free text keeps the patient's words and cannot hide a known mismatch or an emergency", () => {
  const odd = storedReason("ajeeb si awaaz aati hai")!;
  assert.equal(odd.unverified, true);
  assert.ok(matchesReason("Dermatology", odd));
  const classified = freeTextReason("ajeeb si awaaz", ["ENT", "Not A Department"])!;
  assert.ok(matchesReason("ENT", classified) && !matchesReason("Dermatology", classified));
  assert.equal(matchesReason("Dermatology", storedReason("toothache")!), false);
  assert.equal(storedReason("saans nahi aa rahi"), undefined);
  assert.equal(storedReason(""), undefined);
  assert.ok(matchesReason("Homeopathy", visitRequest("fever").reason!), "an unlisted specialization is not a clear mismatch");
});
