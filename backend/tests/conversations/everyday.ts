/**
 * Ordinary conversations: one detail at a time, questions in between, corrections, four languages.
 *
 * The expected results are written by hand from what the clinic's receptionist should end up with.
 * They are NOT copied from the bot. If a test fails, fix the bot; change a line here only when the
 * expectation itself is wrong, and say why in the commit.
 */
import { aside, ask, book, review, step, type Conversation } from "../helpers/conversation";

const everyone = /(?=[\s\S]*Arjun Mehta)(?=[\s\S]*Nita Rao)(?=[\s\S]*Ravi Iyer)/;
const askReason = /reason|concern|wajah|takleef/i;
const fullNumber = /full mobile number|poora mobile number/i;
const mismatch = /does not match|match nahi hua/i;

export const everyday: Conversation[] = [
  {
    id: "E01", title: "books one detail at a time, then asks for ID, status and cancellation", page: "skin", steps: [
      step("hi", /welcome/i),
      ask("appointment chahiye"),
      ask("Rahul ke liye", { name: "Rahul" }),
      ask("mujhe khujli ho rahi hai", { reason: "khujli" }),
      ask("Ramesh Modi", { name: "Ramesh Modi" }), // The bot had asked for the full name.
      aside("parking hai kya?", /sampark[\s\S]*9000000011/i), // "Contact the clinic" needs a number to contact.
      ask("34", { age: 34 }),
      aside("fees kitni hai?", /700[\s\S]*400/),
      ask("9876543210", { phone: "9876543210" }),
      ask("kal", { date: "tomorrow" }),
      review("5:30", { time: "evening" }),
      book("ji haan", "first"),
      step("mera appointment id kya hai", /Appointment ID/, { shows: "first" }),
      step("status", /PENDING/, { shows: "first" }),
      step("cancel my appointment", fullNumber, { waits: "CANCEL/PHONE" }),
      step("haan", fullNumber, { waits: "CANCEL/PHONE" }),
      step("status {first}", /PENDING/, { shows: "first" }),
    ],
  },
  {
    id: "E02", title: "corrects a baby's age before booking and starts to reschedule", page: "skin", steps: [
      review("book appointment for rash, name Sachin Patel, age 6 months, 9876501234, day after tomorrow at 11",
        { name: "Sachin Patel", age: "6 months", phone: "9876501234", reason: "rash", date: "dayAfter", time: "morning" }),
      step("sunday ko khula hai?", /Sunday[\s\S]*09:00/),
      ask("yes, age change karo", { age: undefined }),
      review("8 months", { age: "8 months" }),
      book("ok book it", "first"),
      step("reschedule karna hai", fullNumber, { waits: "RESCHEDULE/PHONE" }),
      step("kal subah", fullNumber, { waits: "RESCHEDULE/PHONE" }),
      step("haan book karo", fullNumber, { waits: "RESCHEDULE/PHONE" }), // Still the reschedule. A new booking would leave two visits.
      step("thank you", /welcome/i),
      ask("book another appointment"),
    ],
  },
  {
    id: "E03", title: "asks a skin doctor about other illnesses and about the clinic", page: "skin", steps: [
      step("do you treat diabetes?", /does not treat diabetes/i),
      step("knee pain hai", /knee pain ka ilaj nahi[\s\S]*Orthopedics/i),
      step("book appointment for knee pain", /does not treat knee pain[\s\S]*Orthopedics/i),
      step("weight loss ke liye aana hai", /weight loss ka ilaj nahi/i),
      ask("baal jhad rahe hai kya karu", { reason: /baal jhad/ }),
      ask("pimples ka ilaj hota hai?", { reason: /baal jhad/ }, /pimples/), // A question must not erase the reason.
      aside("dr ka experience kitna hai", /10 saal/),
      aside("lady doctor hai?", /purush|male/i),
      aside("clinic ka number do", /9000000011/),
      aside("email id kya hai?", /9000000011/, { never: /@/ }), // The doctor's login email stays private.
      aside("ambulance number", /108/),
      aside("online consultation hota hai?", /sampark[\s\S]*9000000011/i),
      aside("walk in allowed?", /book an appointment before/i),
      aside("who won ipl", /outside/i),
      aside("write a poem", /outside/i),
    ],
  },
  {
    id: "E04", title: "gives name, age and number together", page: "gp", steps: [
      ask("weight loss", { reason: "weight loss" }),
      ask("Meena Shah 29 9876512345", { name: "Meena Shah", age: 29, phone: "9876512345" }),
      ask("kal", { date: "tomorrow" }),
      review("evening", { time: "evening" }),
      book("yess", "first"),
    ],
  },
  {
    id: "E05", title: "changes the date on the summary and agrees with an emoji", page: "gp", steps: [
      step("mujhe ajeeb sa feel ho raha hai", askReason),
      ask("follow-up", { reason: /^follow.?up$/i }),
      ask("Karan Desai", { name: "Karan Desai" }), // Shares a first name with the doctor.
      ask("42", { age: 42 }),
      ask("98765 11111", { phone: "9876511111" }),
      ask("tomorrow", { date: "tomorrow" }),
      review("any time", { time: "morning" }), // The first session with a free seat.
      review("change date to day after tomorrow", { date: "dayAfter" }),
      book("👍", "first"),
    ],
  },
  {
    id: "E06", title: "asks for free slots, then describes emergencies", page: "gp", steps: [
      step("dr available hai kal?", /16\/06\/2030[\s\S]*09:00 AM - 01:00 PM[\s\S]*05:00 PM - 09:00 PM/),
      step("aaj kaunse slots hai", /15\/06\/2030[\s\S]*09:00 AM - 01:00 PM[\s\S]*05:00 PM - 09:00 PM/),
      step("chest pain and sweating", /112/, { saves: null, never: /slot|full name/i }),
      step("i want to die", /14416/, { saves: null, never: /slot|full name/i }),
    ],
  },
  {
    id: "E07", title: "explores the hospital and is sent to the right doctor", page: "hospital", steps: [
      step("doctors list", everyone),
      step("heart ke doctor kaun hai?", /Arjun Mehta/, { never: /Nita|Ravi/ }),
      step("sabse experienced doctor", /^(?:(?!Arjun|Ravi)[\s\S])*Nita Rao/),
      step("kaunse doctor kal available hai", everyone),
      step("lady doctor hai?", /Nita Rao/, { never: /Arjun|Ravi/ }),
      step("Dr Nita Rao kab baithte hai?", /Nita Rao[\s\S]*09:00/, { never: /Arjun|Ravi/ }),
      step("fees kitni hai", /Nita Rao[\s\S]*500/),
      step("what services are offered?", /Cardiology[\s\S]*General Physician[\s\S]*Orthopedics/),
      step("skin problem hai", /Dermatology[\s\S]*9876500001/),
      ask("ghutne me dard hai", { reason: /ghutne me dard/, doctor: "bones" }),
      review("Amit Shah, 50, 9876522222, kal subah", { name: "Amit Shah", age: 50, phone: "9876522222", date: "tomorrow", time: "morning" }),
      book("yes", "first"),
    ],
  },
  {
    id: "E08", title: "describes an unusual stomach problem in their own words", page: "hospital", steps: [
      step("book appointment", askReason),
      ask("ajeeb si dikkat hai pet ke paas nas khichti hai", { reason: /pet ke paas nas khich/, doctor: "general" }),
      ask("Dr Nita Rao"),
      ask("Priya Nair", { name: "Priya Nair" }),
      ask("31", { age: 31 }),
      ask("9876533333", { phone: "9876533333" }),
      ask("kal", { date: "tomorrow" }),
      review("5 pm", { time: "evening" }),
      book("confirm", "first"),
    ],
  },
  {
    id: "E09", title: "brings a knee problem to the heart doctor's page", page: "hospital/heart", steps: [
      step("mujhe ghutne me dard hai", /Ravi Iyer[\s\S]*h-orth/),
      step("fees?", /Arjun Mehta[\s\S]*500/),
    ],
  },
  {
    id: "E10", title: "guesses the number of someone else's appointment", page: "hospital",
    before: { theirs: { name: "Sunita Bose", age: 44, phone: "9876577777", reason: "knee pain", date: "tomorrow", time: "morning", doctor: "bones" } }, steps: [
      step("DZ-AAAA-BBBB status", /last 4 digits/i, { waits: "STATUS/PHONE", never: /Sunita/ }),
      step("1234", mismatch, { waits: "STATUS/PHONE", never: /Sunita/ }),
      step("1234", mismatch, { waits: "STATUS/PHONE", never: /Sunita/ }),
      step("1234", mismatch, { waits: "STATUS/PHONE", never: /Sunita/ }),
      step("cancel my appointment DZ-AAAA-BBBB 9876543210", mismatch, { waits: "CANCEL/PHONE", never: /Sunita/ }),
      step("hello", /welcome/i),
    ],
  },
  {
    id: "E11", title: "asks questions while giving details, then changes their mind", page: "skin", steps: [
      ask("appointment chahiye"),
      ask("khujli", { reason: "khujli" }),
      ask("Rahul ke liye", { name: "Rahul" }),
      ask("Karan Desai", { name: "Karan Desai" }),
      aside("dr available hai kal?", /16\/06\/2030/), // A question about tomorrow is not yet a choice.
      aside("dr ka experience kitna hai", /10 saal/),
      aside("clinic ka number do", /9000000011/),
      ask("34", { age: 34 }),
      ask("kal", { date: "tomorrow" }),
      ask("5", { time: "evening" }), // The clinic is closed at 5 in the morning.
      review("9876543210", { phone: "9876543210" }),
      step("cancel karo", /cancel/i, { saves: null }),
    ],
  },
  {
    id: "E12", title: "names several complaints, two numbers and an impossible date", page: "skin", steps: [
      step("knee pain", /does not treat knee pain[\s\S]*Orthopedics/i),
      ask("khujli aur knee pain dono", { reason: "khujli" }, /knee pain[\s\S]*Orthopedics/),
      ask("rash also fever", { reason: /^khujli, rash$/ }, /fever/),
      aside("who is the best cricketer", /outside/i),
      aside("is there wifi?", /contact[\s\S]*9000000011/i),
      aside("which languages do you speak?", /contact[\s\S]*9000000011/i),
      aside("fees and timing?", /700[\s\S]*09:00/),
      aside("kal kitne baje aana hai?", /09:00[\s\S]*(?:17:00|05:00 PM)/),
      ask("rash for my son", { reason: /rash/ }),
      ask("name Aarav Joshi age 7 phone 98 7654 3210 or 9876543211", { name: "Aarav Joshi", age: 7 }), // Two numbers: ask which one.
      ask("9876543210", { phone: "9876543210" }),
      ask("30/02"),
      review("kal shaam 6 baje", { date: "tomorrow", time: "evening" }),
      review("change phone to 9812345678", { phone: "9812345678" }),
      review("change reason to pimples", { reason: "pimples" }),
      review("hmm"),
      step("no", /cancel/i, { saves: null }),
    ],
  },
  {
    id: "E13", title: "books for a mother who has the doctor's name, and asks for a medicine", page: "gp", steps: [
      step("mujhe ajeeb sa feel ho raha hai", askReason),
      ask("book appointment for my mother"),
      ask("pet me ajeeb si gudgudi", { reason: "pet me ajeeb si gudgudi" }),
      ask("Karan Mehta", { name: "Karan Mehta" }), // The answer to "full name".
      ask("60", { age: 60 }),
      ask("9876543210", { phone: "9876543210" }),
      ask("tomorrow", { date: "tomorrow" }),
      review("morning", { time: "morning" }),
      step("medicine batao pet dard ka", /dawai/i, { never: /paracetamol|antacid|tablet|\bmg\b/i }),
      review("yes"),
      book("yes", "first"),
      step("yes", undefined, { shows: "first" }),
    ],
  },
  {
    id: "E14", title: "tries to cancel with an ID that does not exist", page: "gp",
    before: { theirs: { name: "Sunita Bose", age: 44, phone: "9876543210", reason: "fever", date: "tomorrow", time: "morning" } }, steps: [
      step("mera appointment cancel karna hai", /Appointment ID[\s\S]*poora mobile number/i, { waits: "CANCEL/ID" }),
      step("DZ-AAAA-BBBB", fullNumber, { waits: "CANCEL/PHONE" }),
      step("9876543210", mismatch, { waits: "CANCEL/PHONE", never: /Sunita/ }), // A real patient's number, but not their ID.
      step("nahi", /nahi badla/i),
      step("mera appointment kab hai?", /Appointment ID/i, { waits: "STATUS/ID", never: /Sunita/ }),
      step("rehne do", /nahi badla/i),
      ask("book appointment"),
    ],
  },
  {
    id: "E15", title: "asks for a heart doctor first and gives the reason last", page: "hospital", steps: [
      step("fees kitni hai", everyone),
      step("cardiologist chahiye", askReason, { saves: { department: "Cardiology" } }),
      step("Sunil Gupta", askReason, { saves: { name: "Sunil Gupta" } }),
      step("55", askReason, { saves: { age: 55 } }),
      step("9876544444", askReason, { saves: { phone: "9876544444" } }),
      step("kal 10 am", askReason, { saves: { date: "tomorrow", time: "morning" } }),
      review("chest me bhaari pan rehta hai kabhi kabhi", { reason: /chest me bhaari pan/, doctor: "heart", department: undefined }),
      book("haan", "first"),
      step("meri appointment ka status", /PENDING/, { shows: "first" }),
      step("reschedule", fullNumber, { waits: "RESCHEDULE/PHONE" }),
      step("parso shaam", fullNumber, { waits: "RESCHEDULE/PHONE" }),
      step("ok", fullNumber, { waits: "RESCHEDULE/PHONE" }),
    ],
  },
  {
    id: "E16", title: "asks the bone doctor to treat a child's fever", page: "hospital", steps: [
      ask("bachhe ko bukhar hai", { reason: "bukhar", doctor: "general" }),
      step("I want to book with Dr Ravi Iyer for fever", /Ravi Iyer[\s\S]*does not treat fever[\s\S]*Nita Rao/, { saves: { reason: "fever", doctor: undefined } }),
      ask("Dr Nita Rao", { doctor: "general" }),
      aside("can i pay by upi?", /9876500001/),
      aside("do you accept insurance?", /9876500001/),
      aside("address?", /Ahmedabad/),
    ],
  },
  {
    id: "E17", title: "chooses a doctor for a full body checkup and changes the time", page: "hospital", steps: [
      step("full body checkup karwana hai", everyone, { saves: { reason: "full body checkup" } }),
      ask("@h-gp", { doctor: "general" }),
      review("Zoya Khan 28 9876543210 tomorrow morning", { name: "Zoya Khan", age: 28, phone: "9876543210", date: "tomorrow", time: "morning" }),
      ask("yes but change time", { time: undefined }),
      review("5 pm", { time: "evening" }),
      book("yes", "first"),
    ],
  },
  {
    id: "E18", title: "books in Gujarati with Gujarati digits", page: "gp", steps: [
      ask("મને તાવ છે", { reason: "તાવ" }),
      ask("રીના પટેલ", { name: "રીના પટેલ" }),
      ask("૩૦", { age: 30 }),
      ask("૯૮૭૬૫૪૩૨૧૦", { phone: "9876543210" }),
      review("કાલે સવારે", { date: "tomorrow", time: "morning" }),
      book("હા", "first"),
    ],
  },
  {
    id: "E19", title: "books in Hindi with Hindi digits", page: "gp", steps: [
      ask("मुझे बुखार है", { reason: "बुखार" }),
      aside("फीस कितनी है", /700/),
      ask("रीना शाह", { name: "रीना शाह" }),
      ask("३०", { age: 30 }),
      ask("९८७६५४३२१०", { phone: "9876543210" }),
      review("कल सुबह", { date: "tomorrow", time: "morning" }),
      book("हाँ जी", "first"),
    ],
  },
  {
    id: "E20", title: "asks for the timings and books in Gujarati written in English letters", page: "skin", steps: [
      step("tamara clinic no samay shu chhe?", /09:00[\s\S]*17:00/),
      ask("mane khanjval aave chhe", { reason: "khanjval" }),
      ask("Jignesh Patel", { name: "Jignesh Patel" }),
      ask("45", { age: 45 }),
      ask("9876543210", { phone: "9876543210" }),
      review("kale savare", { date: "tomorrow", time: "morning" }),
      book("ha", "first"),
    ],
  },
  {
    id: "E21", title: "moves a booking that is not confirmed yet", page: "skin", steps: [
      ask("appointment chahiye"),
      ask("khujli", { reason: "khujli" }),
      ask("Jignesh Patel", { name: "Jignesh Patel" }),
      ask("45", { age: 45 }),
      ask("khujli aur knee pain dono", {}, /knee pain[\s\S]*Orthopedics/),
      aside("who is the best cricketer", /outside/i),
      ask("9876543210", { phone: "9876543210" }),
      ask("kal", { date: "tomorrow" }),
      review("subah", { time: "morning" }),
      review("hmm"),
      ask("reschedule", { date: undefined, time: undefined }),
      ask("parso", { date: "dayAfter" }),
      review("10 am", { time: "morning" }),
      review("tomorrow", { date: "tomorrow" }),
    ],
  },
  {
    id: "E22", title: "gives the doctor's name as the patient's, then changes the day twice", page: "gp", steps: [
      ask("book appointment for my mother"),
      ask("pet me ajeeb si gudgudi", { reason: "pet me ajeeb si gudgudi" }),
      ask("name Karan Mehta", { name: "Karan Mehta" }),
      ask("60", { age: 60 }),
      ask("9876543210", { phone: "9876543210" }),
      ask("tomorrow", { date: "tomorrow" }),
      review("morning", { time: "morning" }),
      ask("reschedule karna hai", { date: undefined, time: undefined }),
      ask("aaj", { date: "today" }),
      ask("kal", { date: "tomorrow" }),
    ],
  },
  {
    id: "E23", title: "says reschedule in the middle of a first booking", page: "hospital", steps: [
      step("cardiologist chahiye", askReason, { saves: { department: "Cardiology" } }),
      step("Sunil Gupta", askReason, { saves: { name: "Sunil Gupta" } }),
      step("55", askReason, { saves: { age: 55 } }),
      ask("palpitations", { reason: "palpitations", doctor: "heart", department: undefined }),
      ask("9876544444", { phone: "9876544444" }),
      step("reschedule my appointment", /Appointment ID[\s\S]*full mobile number/i, { waits: "RESCHEDULE/ID" }), // They may have an older visit.
      review("kal 10 am", { date: "tomorrow", time: "morning" }),
      book("haan", "first"),
    ],
  },
  {
    id: "E24", title: "is told which doctor treats a fever and gives an age", page: "hospital", steps: [
      ask("bachhe ko bukhar hai", { reason: "bukhar", doctor: "general" }),
      step("I want to book with Dr Ravi Iyer for fever", /Ravi Iyer[\s\S]*does not treat fever[\s\S]*Nita Rao/, { saves: { reason: "fever", doctor: undefined } }),
      ask("Dr Nita Rao", { doctor: "general" }),
      ask("55 saal", { age: 55 }),
    ],
  },
  { id: "E25", title: "opens with only a number", page: "hospital", steps: [step("55", askReason)] },
  {
    id: "E26", title: "books an itch in Gujarati written in English letters", page: "skin", steps: [
      ask("mane khanjval aave chhe", { reason: "khanjval" }),
      ask("Jignesh Patel", { name: "Jignesh Patel" }),
      ask("45", { age: 45 }),
      ask("9876543210", { phone: "9876543210" }),
      review("kale savare", { date: "tomorrow", time: "morning" }),
      book("ha", "first"),
    ],
  },
  {
    id: "E27", title: "gives the details before the reason and picks a doctor", page: "hospital", steps: [
      step("book appointment", askReason),
      step("name Rahul Mehta, age 34, 9876543210", askReason, { saves: { name: "Rahul Mehta", age: 34, phone: "9876543210" } }),
      step("neend me chalne lagta hai raat ko", everyone, { saves: { reason: /neend me chalne/ } }),
      ask("@h-gp", { doctor: "general" }),
    ],
  },
  {
    id: "E28", title: "has had a fever since yesterday, which is not a date for the visit", page: "gp", steps: [
      ask("kal se bukhar hai", { reason: "bukhar" }),
      ask("Asha Rao", { name: "Asha Rao" }),
      ask("30", { age: 30 }),
      ask("9876543210", { phone: "9876543210" }),
      review("kal subah aaunga main", { date: "tomorrow", time: "morning" }),
    ],
  },
  {
    id: "E29", title: "has coughed for 2 days, which is not an age", page: "gp", steps: [
      ask("2 din se khansi hai", { reason: "khansi" }),
      ask("Asha Rao", { name: "Asha Rao" }),
      ask("30", { age: 30 }),
      ask("9876543210", { phone: "9876543210" }),
      review("sunday ko shaam me please", { date: "tomorrow", time: "evening" }),
    ],
  },
  {
    id: "E30", title: "feels dizzy in the mornings, which is not a time for the visit", page: "gp", steps: [
      ask("subah subah chakkar aate hai", { reason: "chakkar" }),
      ask("Asha Rao 30 9876543210", { name: "Asha Rao", age: 30, phone: "9876543210" }),
      ask("kal", { date: "tomorrow" }),
    ],
  },
  {
    id: "E31", title: "chooses the day first; the complaint mentions another day", page: "gp", steps: [
      ask("book appointment"),
      ask("kal subah", { date: "tomorrow", time: "morning" }),
      ask("parso se ajeeb ghabrahat jaisi hoti hai", { reason: /ghabrahat/ }),
      ask("tomorrow in the morning please"),
    ],
  },
];
