/**
 * Conversations written to break the bot: moved and cancelled visits, a second patient, several
 * complaints, treatments that are not listed, IDs and numbers of other people.
 *
 * The same rule as in everyday.ts: the results are what should happen, never a copy of what the bot does.
 */
import { ask, book, review, step, type Conversation, type Details } from "../helpers/conversation";

const everyone = /(?=[\s\S]*Arjun Mehta)(?=[\s\S]*Nita Rao)(?=[\s\S]*Ravi Iyer)/;
const askReason = /reason|concern|wajah|takleef/i;
const fullNumber = /full mobile number|poora mobile number/i;
const mismatch = /does not match|match nahi hua/i;
const stays = /stays booked|bani rahegi/i;

const rahul: Details = { name: "Rahul Mehta", age: 34, phone: "9876543210", reason: "rash" };
const rohit: Details = { name: "Rohit Jain", age: 34, phone: "9876600001", reason: "rash" };
const mohit: Details = { name: "Mohit Jain", age: 34, phone: "9876600002", reason: "rash" };
const sumit: Details = { name: "Sumit Jain", age: 34, phone: "9876600003", reason: "rash" };
const aman: Details = { name: "Aman Verma", age: 29, phone: "9811100002", reason: "rash" };
const firstVisit = { date: "tomorrow", time: "morning" } as const;

export const difficult: Conversation[] = [
  {
    id: "D01", title: "leaves a reschedule to book for a wife; the first visit stays", page: "skin", steps: [
      review("rash hai, mera naam Rahul Mehta, 34, 9876543210, kal subah", { ...rahul, ...firstVisit }),
      book("haan", "first"),
      step("reschedule karna hai", fullNumber, { waits: "RESCHEDULE/PHONE" }),
      ask("9876543210", { ...rahul, moves: "first" }, stays),
      ask("meri wife ke liye bhi appointment chahiye", {}, undefined, { startsOver: true }),
      review("Priya Mehta, 30, 9876543210, rash, kal shaam", { name: "Priya Mehta", age: 30, phone: "9876543210", reason: "rash", date: "tomorrow", time: "evening" }),
      book("haan", "second"),
      step("status {second}", /PENDING[\s\S]*Priya Mehta/, { shows: "second" }),
    ],
  },
  {
    id: "D02", title: "cancels while a second booking is open: only the open one stops", page: "skin", steps: [
      review("Book appointment for rash, name Rahul Mehta, age 34, phone 9876543210, tomorrow 10 AM", { ...rahul, ...firstVisit }),
      book("yes", "first"),
      step("cancel my appointment", fullNumber, { waits: "CANCEL/PHONE" }),
      ask("book appointment"),
      step("cancel my appointment", /unchanged/i, { saves: null, shows: "first" }),
      step("9876543210", undefined, { never: /10-digit mobile number/i }), // They have just sent it.
      step("haan cancel kar do", fullNumber, { waits: "CANCEL/PHONE" }),
      step("yes", fullNumber, { waits: "CANCEL/PHONE" }),
      step("my appointment id?", /Appointment ID/, { shows: "first" }),
    ],
  },
  {
    id: "D03", title: "moves a visit twice and corrects the surname", page: "skin", steps: [
      review("Book appointment for rash, name Rahul Mehta, age 34, phone 9876543210, tomorrow 10 AM", { ...rahul, ...firstVisit }),
      book("yes", "first"),
      ask("reschedule my appointment 9876543210", { ...rahul, moves: "first" }, stays),
      review("kal shaam 6 baje book kar do", { date: "tomorrow", time: "evening" }, undefined, { shows: "first" }),
      book("yes", "second", { cancels: "first" }),
      step("reschedule", fullNumber, { waits: "RESCHEDULE/PHONE" }),
      ask("9876543210", { ...rahul, moves: "second" }, stays),
      review("name Rahul Mehra, day after tomorrow 11 am", { name: "Rahul Mehra", date: "dayAfter", time: "morning" }, undefined, { shows: "second" }),
      book("yes", "third", { cancels: "second" }),
    ],
  },
  {
    id: "D04", title: "has a rash and knee pain; the skin doctor sees only the rash", page: "skin", steps: [
      ask("mujhe rash hai aur ghutne me dard bhi", { reason: "rash" }, /ghutne me dard[\s\S]*Orthopedics/),
      ask("Amit Shah", { name: "Amit Shah" }),
      ask("45", { age: 45 }),
      ask("9876511111", { phone: "9876511111" }),
      review("kal subah", { date: "tomorrow", time: "morning" }),
      book("theek hai book karo", "first"),
    ],
  },
  {
    id: "D05", title: "wants a treatment that is not listed and accepts a consultation", page: "skin", steps: [
      step("chemical peel karwana hai", /list[\s\S]*consultation/i, { offers: "chemical peel consultation" }),
      ask("haan", { reason: "chemical peel consultation" }),
      review("Neha Rao, 28, 9876522222, kal 11 baje", { name: "Neha Rao", age: 28, phone: "9876522222", date: "tomorrow", time: "morning" }),
      book("ok", "first"),
    ],
  },
  {
    id: "D06", title: "asks about one treatment and books a consultation for another", page: "skin", steps: [
      step("do you do botox?", /list[\s\S]*consultation/i, { offers: "botox consultation" }),
      review("chemical peel consultation, name Neha Rao, 28, 9876522223, kal 11 baje",
        { name: "Neha Rao", age: 28, phone: "9876522223", reason: "chemical peel consultation", date: "tomorrow", time: "morning" }),
      book("yes", "first"),
    ],
  },
  {
    id: "D07", title: "wants surgery, then an acne treatment, then nothing", page: "skin", steps: [
      step("mujhe surgery karwani hai", /surgery ka ilaj nahi/i),
      ask("acne ka treatment", { reason: /acne/ }),
      step("nahi rehne do", /cancel/i, { saves: null }),
    ],
  },
  {
    id: "D08", title: "changes the reason to one the skin doctor does not treat", page: "skin", steps: [
      ask("appointment chahiye"),
      ask("reason: tattoo", { reason: "tattoo" }),
      ask("Karan Shah", { name: "Karan Shah" }),
      step("Age 34, fever, 3 days", /does not treat fever/i, { saves: { age: 34, reason: undefined } }),
      ask("9876533333", { phone: "9876533333" }),
      ask("tomorrow 10 am", { date: "tomorrow", time: "morning" }),
    ],
  },
  {
    id: "D09", title: "has two problems that no single doctor sees and picks the bone doctor", page: "hospital", steps: [
      step("skin problem aur ghutne me dard hai", /skin problem[^\n]*nahi[\s\S]*ghutne me dard[^\n]*Ravi Iyer/, { saves: { reason: "skin problem, ghutne me dard" } }),
      step("dono ke liye", /skin problem[^\n]*nahi[\s\S]*ghutne me dard[^\n]*Ravi Iyer/),
      ask("Dr Ravi Iyer", { reason: "ghutne me dard", doctor: "bones" }, /skin problem/),
      review("Amit Shah, 50, 9876522222, kal subah", { name: "Amit Shah", age: 50, phone: "9876522222", date: "tomorrow", time: "morning" }),
      book("haan", "first"),
    ],
  },
  {
    id: "D10", title: "wants a dentist, then an angioplasty", page: "hospital", steps: [
      step("root canal karana hai", /Dentistry[\s\S]*9876500001/),
      step("angioplasty chahiye", /list[\s\S]*consultation/i, { offers: "angioplasty consultation" }),
      ask("haan", { reason: "angioplasty consultation", doctor: "heart" }),
      review("Vijay Rao, 60, 9876544444, kal 12 baje", { name: "Vijay Rao", age: 60, phone: "9876544444", date: "tomorrow", time: "morning" }),
      book("yes", "first"),
    ],
  },
  {
    id: "D11", title: "looks for doctors by gender, day and problem without booking", page: "hospital", steps: [
      step("female heart specialist?", /no female doctor[\s\S]*Arjun Mehta/i),
      step("lady doctor hai?", /Nita Rao/, { never: /Arjun|Ravi/ }),
      step("male doctor for knee?", /Ravi Iyer/, { never: /Arjun|Nita/ }),
      step("kal kaun se doctor available hai?", everyone),
      step("who treats knee pain and fever?", /Nita Rao|Ravi Iyer/, { never: /assigned|full name/i }),
    ],
  },
  {
    id: "D12", title: "reduces two problems to one and books for a baby", page: "hospital", steps: [
      ask("bukhar aur ghutne me dard", { reason: "bukhar, ghutne me dard", doctor: "general" }),
      ask("yes"),
      ask("fever ke liye", { reason: "fever" }),
      ask("Sita Rao, 6 months, 9876555555, kal", { name: "Sita Rao", age: "6 months", phone: "9876555555", date: "tomorrow" }),
      review("any time", { time: "morning" }),
      book("yes", "first"),
    ],
  },
  {
    id: "D13", title: "names an itch and a toothache in Gujarati", page: "skin", steps: [
      ask("મને ખંજવાળ છે અને દાંતમાં દુખાવો છે", { reason: "ખંજવાળ" }, /દાંતમાં દુખાવો[\s\S]*Dentistry/),
      review("રાહુલ મહેતા, 34, 9876543211, કાલે સવારે", { name: "રાહુલ મહેતા", age: 34, phone: "9876543211", date: "tomorrow", time: "morning" }),
      book("હા", "first"),
    ],
  },
  {
    id: "D14", title: "names ringworm and a fever in Hindi", page: "skin", steps: [
      ask("मुझे दाद है और बुखार भी है", { reason: "दाद" }, /बुखार[\s\S]*अलग/),
      review("नाम रीना शाह, उम्र 28, 9876543212, कल सुबह", { name: "रीना शाह", age: 28, phone: "9876543212", date: "tomorrow", time: "morning" }),
      book("हाँ", "first"),
    ],
  },
  {
    id: "D15", title: "wants both problems handled at once", page: "hospital", steps: [
      step("skin problem aur ghutne me dard hai", /skin problem[^\n]*nahi[\s\S]*ghutne me dard[^\n]*Ravi Iyer/, { saves: { reason: "skin problem, ghutne me dard" } }),
      step("dono ke liye", /skin problem[^\n]*nahi[\s\S]*ghutne me dard[^\n]*Ravi Iyer/),
    ],
  },
  {
    id: "D16", title: "picks the bone doctor for one of two problems", page: "hospital", steps: [
      step("skin problem aur ghutne me dard hai", /skin problem[^\n]*nahi[\s\S]*ghutne me dard[^\n]*Ravi Iyer/, { saves: { reason: "skin problem, ghutne me dard" } }),
      ask("Dr Ravi Iyer", { reason: "ghutne me dard", doctor: "bones" }, /skin problem/),
    ],
  },
  { id: "D17", title: "asks who treats two problems", page: "hospital", steps: [step("who treats knee pain and fever?", /Nita Rao|Ravi Iyer/, { never: /assigned|full name/i })] },
  { id: "D18", title: "asks who treats one problem", page: "hospital", steps: [step("who treats knee pain?", /Ravi Iyer/, { never: /assigned|full name|Arjun/i })] },
  { id: "D19", title: "asks in Hinglish who treats two problems", page: "hospital", steps: [step("kaun se doctor bukhar aur ghutne ka dard dekhte hain?", /Nita Rao/, { never: /Arjun/ })] },
  {
    id: "D20", title: "stops a second booking, then really wants to cancel the first", page: "skin", steps: [
      review("Book appointment for rash, name Rohit Jain, age 34, phone 9876600001, tomorrow 10 AM", { ...rohit, ...firstVisit }),
      book("yes", "first"),
      step("cancel my appointment", fullNumber, { waits: "CANCEL/PHONE" }),
      ask("book appointment"),
      step("cancel my appointment", /unchanged/i, { saves: null, shows: "first" }),
      step("9876600001", undefined, { never: /10-digit mobile number/i }),
      step("haan cancel kar do", fullNumber, { waits: "CANCEL/PHONE" }),
      step("yes", fullNumber, { waits: "CANCEL/PHONE" }),
      step("my appointment id?", /Appointment ID/, { shows: "first" }),
    ],
  },
  {
    id: "D21", title: "asks to move a visit to the 12-minute window it is already in", page: "skin", wholeDay: true, steps: [
      review("Book appointment for rash, name Mohit Jain, age 34, phone 9876600002, tomorrow 10 AM", { ...mohit, date: "tomorrow", time: "wholeDay" }),
      book("yes", "first"),
      ask("reschedule my appointment 9876600002", { ...mohit, moves: "first" }, stays),
      step("kal subah 10 baje book kar do", /isi date aur time/i, { saves: { date: "tomorrow", time: "wholeDay" } }),
      step("yes", /same date and time|already on this date/i),
    ],
  },
  {
    id: "D22", title: "moves a visit with a corrected surname and asks for the new ID", page: "skin", steps: [
      review("Book appointment for rash, name Sumit Jain, age 34, phone 9876600003, tomorrow 10 AM", { ...sumit, ...firstVisit }),
      book("yes", "first"),
      step("reschedule", fullNumber, { waits: "RESCHEDULE/PHONE" }),
      ask("9876600003", { ...sumit, moves: "first" }, stays),
      review("name Sumit Mehra, day after tomorrow 11 am", { name: "Sumit Mehra", date: "dayAfter", time: "morning" }, undefined, { shows: "first" }),
      book("yes", "second", { cancels: "first" }),
      step("meri appointment id batao", /Appointment ID/, { shows: "second" }),
    ],
  },
  {
    id: "D23", title: "knows another patient's number but not the ID", page: "skin", before: { theirs: { ...mohit, ...firstVisit } }, steps: [
      step("cancel karna hai", /Appointment ID[\s\S]*poora mobile number/i, { waits: "CANCEL/ID" }),
      step("9876600002", /Appointment ID/, { waits: "CANCEL/ID", never: /Mohit/ }),
      step("DZ-ZZZZ-ZZZZ", mismatch, { waits: "CANCEL/PHONE", never: /Mohit/ }),
    ],
  },
  {
    id: "D24", title: "says yes after being sent to a dentist", page: "skin", steps: [
      step("toothache hai", /toothache ka ilaj nahi[\s\S]*Dentistry/i),
      step("yes", /book appointment/i),
    ],
  },
  {
    id: "D25", title: "starts a booking and stops it at once", page: "skin", steps: [
      ask("book appointment"),
      step("cancel my appointment", /cancel/i, { saves: null }),
    ],
  },
  {
    id: "D26", title: "insists on both problems before choosing", page: "hospital", steps: [
      step("skin problem aur ghutne me dard hai", /skin problem[^\n]*nahi[\s\S]*ghutne me dard[^\n]*Ravi Iyer/, { saves: { reason: "skin problem, ghutne me dard" } }),
      step("dono ke liye", /skin problem[^\n]*nahi[\s\S]*ghutne me dard[^\n]*Ravi Iyer/),
      ask("Dr Ravi Iyer", { reason: "ghutne me dard", doctor: "bones" }, /skin problem/),
    ],
  },
  {
    id: "D27", title: "asks five times who can help, without booking", page: "hospital", steps: [
      step("kaun se doctor bukhar aur ghutne ka dard dekhte hain?", /Nita Rao/, { never: /Arjun/ }),
      step("kaun se doctor skin aur ghutne ka dard dekhte hain?", /(?=[\s\S]*skin)(?=[\s\S]*Ravi Iyer)/i, { never: /Arjun/ }), // Say that nobody sees skin.
      step("kal bukhar ke liye kaunse doctor available hai?", /16\/06\/2030[\s\S]*Nita Rao/, { never: /Arjun|Ravi/ }),
      step("lady doctor for fever?", /Nita Rao/, { never: /Arjun|Ravi/ }),
      step("lady doctor for chest tightness?", /no female doctor[\s\S]*Arjun Mehta/i),
    ],
  },
  {
    id: "D28", title: "cancels a visit with the number and a clear yes", page: "skin", steps: [
      review("Book appointment for rash, name Rohit Jain, age 34, phone 9876600001, tomorrow 10 AM", { ...rohit, ...firstVisit }),
      book("yes", "first"),
      ask("book appointment"),
      step("cancel my appointment", /unchanged/i, { saves: null, shows: "first" }),
      step("cancel karna hai", fullNumber, { waits: "CANCEL/PHONE" }),
      step("9876600001", /cancel karna chahte/i, { waits: "CANCEL/CONFIRM", shows: "first" }),
      step("haan cancel kar do", /cancel ho gayi/i, { cancels: "first" }),
      step("cancel karna hai", fullNumber, { waits: "CANCEL/PHONE" }),
    ],
  },
  {
    id: "D29", title: "picks the same time, asks the fee, then finds another day", page: "skin", wholeDay: true, steps: [
      review("Book appointment for rash, name Mohit Jain, age 34, phone 9876600002, tomorrow 10 AM", { ...mohit, date: "tomorrow", time: "wholeDay" }),
      book("yes", "first"),
      ask("reschedule my appointment 9876600002", { ...mohit, moves: "first" }, stays),
      step("kal subah 10 baje book kar do", /isi date aur time/i, { saves: { date: "tomorrow", time: "wholeDay" } }),
      step("fees kitni hai?", /700[\s\S]*isi date aur time/i),
      review("parso", { date: "dayAfter" }, undefined, { shows: "first" }),
      book("yes", "second", { cancels: "first" }),
    ],
  },
  {
    id: "D30", title: "gives up after a wrong ID; the other patient's visit stays", page: "skin", before: { theirs: { ...mohit, ...firstVisit } }, steps: [
      step("cancel karna hai", /Appointment ID[\s\S]*poora mobile number/i, { waits: "CANCEL/ID" }),
      step("9876600002", /Appointment ID/, { waits: "CANCEL/ID", never: /Mohit/ }),
      step("DZ-ZZZZ-ZZZZ", mismatch, { waits: "CANCEL/PHONE", never: /Mohit/ }),
      step("rehne do", /nahi badla/i),
    ],
  },
  {
    id: "D31", title: "wants to reschedule but sends only a number", page: "skin", steps: [
      step("reschedule my appointment", /Appointment ID[\s\S]*full mobile number/i, { waits: "RESCHEDULE/ID" }),
      step("9876600009", /Appointment ID/, { waits: "RESCHEDULE/ID" }),
    ],
  },
  {
    id: "D32", title: "says yes twice after a refusal", page: "skin", steps: [
      step("toothache hai", /toothache ka ilaj nahi[\s\S]*Dentistry/i),
      step("yes", /book appointment/i),
      step("हाँ", /अपॉइंटमेंट|appointment/i),
    ],
  },
  {
    id: "D33", title: "says cancel by mistake", page: "skin", steps: [
      step("cancel", /Appointment ID[\s\S]*mobile number/i, { waits: "CANCEL/ID" }),
      step("nahi", /nahi badla/i),
      step("ok", undefined),
    ],
  },
  {
    id: "D34", title: "gives the name after the number, keeps the visit once, then cancels it", page: "skin", steps: [
      ask("mujhe khujli hai, 9811100001, Aman Verma, 29, kal", { name: "Aman Verma", age: 29, phone: "9811100001", reason: "khujli", date: "tomorrow" }),
      review("subah", { time: "morning" }),
      book("haan", "first"),
      step("cancel", fullNumber, { waits: "CANCEL/PHONE" }),
      step("9811100001", /cancel/i, { waits: "CANCEL/CONFIRM", shows: "first" }),
      step("nahi", /nahi badla/i),
      step("cancel", fullNumber, { waits: "CANCEL/PHONE" }),
      step("9811100001", /cancel/i, { waits: "CANCEL/CONFIRM", shows: "first" }),
      step("haan", /cancel ho gayi/i, { cancels: "first" }),
      step("yes", /cancelled|book appointment/i, { shows: "first" }), // Reminds them that it is cancelled.
    ],
  },
  {
    id: "D35", title: "books for a sister in the middle of a reschedule", page: "skin", steps: [
      review("Book appointment for rash, name Aman Verma, age 29, phone 9811100002, tomorrow 10 AM", { ...aman, ...firstVisit }),
      book("yes", "first"),
      step("reschedule", fullNumber, { waits: "RESCHEDULE/PHONE" }),
      ask("9811100002", { ...aman, moves: "first" }, stays),
      ask("parso", { date: "dayAfter" }),
      review("meri behen ke liye bhi rash ka appointment, naam Sita Verma, 24, 9811100003, kal subah",
        { name: "Sita Verma", age: 24, phone: "9811100003", reason: "rash", date: "tomorrow", time: "morning" }, undefined, { startsOver: true }),
      book("haan", "second"),
      step("status", /PENDING[\s\S]*Sita Verma/, { shows: "second" }),
    ],
  },
  {
    id: "D36", title: "adds a treatment that is not listed to a rash", page: "skin", steps: [
      ask("rash hai aur botox bhi karwana hai", { reason: "rash" }, /botox/),
      review("Leena Paul, 41, 9811100004, kal 10 baje", { name: "Leena Paul", age: 41, phone: "9811100004", date: "tomorrow", time: "morning" }),
      book("haan", "first"),
    ],
  },
  {
    id: "D37", title: "adds a hair transplant on the summary", page: "skin", steps: [
      review("Book appointment for acne treatment, name Om Das, 22, 9811100005, tomorrow 10 am",
        { name: "Om Das", age: 22, phone: "9811100005", reason: "acne treatment", date: "tomorrow", time: "morning" }),
      review("reason: acne and hair transplant", { reason: "acne" }, /hair transplant/),
      book("yes", "first"),
    ],
  },
  {
    id: "D38", title: "has had a rash for 6 months at the age of 34", page: "skin", steps: [
      review("Age 34, rash, 6 months, name Om Das, 9811100006, tomorrow 10 am", { name: "Om Das", age: 34, phone: "9811100006", reason: "rash", date: "tomorrow", time: "morning" }),
    ],
  },
  {
    id: "D39", title: "books for a 6 month old son", page: "skin", steps: [
      review("mera beta 6 months ka hai usko rash hai, naam Vihaan Das, 9811100007, kal subah",
        { name: "Vihaan Das", age: "6 months", phone: "9811100007", reason: "rash", date: "tomorrow", time: "morning" }),
      book("haan", "first"),
    ],
  },
  {
    id: "D40", title: "brings a fever to the heart doctor, then changes to the physician", page: "hospital", steps: [
      ask("Dr Arjun Mehta ke saath appointment chahiye, bukhar aur seene me jalan", { reason: "seene me jalan", doctor: "heart" }, /bukhar[\s\S]*Nita Rao/),
      ask("Dr Nita Rao", { reason: "bukhar, seene me jalan", doctor: "general" }), // The physician sees both.
      review("Ravi Kumar 45 9811100008 kal subah", { name: "Ravi Kumar", age: 45, phone: "9811100008", date: "tomorrow", time: "morning" }),
      book("yes", "first"),
    ],
  },
  {
    id: "D41", title: "wants a heart checkup and also a bone doctor", page: "hospital", steps: [
      ask("heart checkup aur haddi ka doctor dono chahiye", { reason: /heart checkup/, doctor: "heart" }, /Arjun Mehta[\s\S]*(?:Ravi Iyer|Orthopedics)|(?:Ravi Iyer|Orthopedics)[\s\S]*Arjun Mehta/),
      ask("yes"),
    ],
  },
  {
    id: "D42", title: "asks the hospital about a toothache", page: "hospital", steps: [
      step("Do you treat toothache?", /Dentistry[\s\S]*9876500001/),
      step("yes", askReason),
    ],
  },
  {
    id: "D43", title: "wants a knee replacement and accepts a consultation", page: "hospital", steps: [
      step("knee replacement surgery karwani hai", /list[\s\S]*consultation/i, { offers: "knee replacement surgery consultation" }),
      ask("yes", { reason: "knee replacement surgery consultation", doctor: "bones" }),
      review("Hari Om, 66, 9811100009, kal 11 baje", { name: "Hari Om", age: 66, phone: "9811100009", date: "tomorrow", time: "morning" }),
      book("yes", "first"),
    ],
  },
  {
    id: "D44", title: "hesitates, asks the fee, and stops two bookings", page: "gp", steps: [
      ask("bukhar hai", { reason: "bukhar" }),
      ask("Rahul Mehta", { name: "Rahul Mehta" }),
      ask("34", { age: 34 }),
      ask("9811100010", { phone: "9811100010" }),
      ask("kal", { date: "tomorrow" }),
      review("subah", { time: "morning" }),
      review("ruko"),
      step("fees kitni?", /700/),
      review("haan"),
      step("meri appointment cancel kar do", /cancel/i, { saves: null }),
      step("9811100010", undefined, { never: /10-digit mobile number/i }),
      ask("I want to book an appointment"),
      step("rehne do", /cancel/i, { saves: null }),
    ],
  },
];
