/**
 * Not part of the 75. X01 closes a gap that was found by breaking the bot on purpose.
 * X02 and X03 check the endings of D34 and E13 on their own.
 * X04 to X10 say the same things as repaired chats in other words, so that a repair does not fit one sentence only.
 */
import { aside, ask, book, review, step, type Conversation } from "../helpers/conversation";

const fullNumber = /full mobile number|poora mobile number/i;

export const extra: Conversation[] = [
  {
    id: "X01", title: "types another patient's details during a reschedule; the first visit stays", page: "skin", steps: [
      review("Book appointment for rash, name Rahul Mehta, age 34, phone 9876543210, tomorrow 10 AM",
        { name: "Rahul Mehta", age: 34, phone: "9876543210", reason: "rash", date: "tomorrow", time: "morning" }),
      book("yes", "first"),
      ask("reschedule my appointment 9876543210", { name: "Rahul Mehta", age: 34, phone: "9876543210", reason: "rash", moves: "first" }),
      review("name Priya Shah, age 30, 9876500099, rash, day after tomorrow 6 pm",
        { name: "Priya Shah", age: 30, phone: "9876500099", reason: "rash", date: "dayAfter", time: "evening" }, /new booking/i, { startsOver: true }),
      book("yes", "second"),
    ],
  },
  {
    id: "X02", title: "keeps the visit once, then cancels it", page: "skin", steps: [
      review("mujhe khujli hai, naam Aman Verma, 29, 9811100001, kal subah",
        { name: "Aman Verma", age: 29, phone: "9811100001", reason: "khujli", date: "tomorrow", time: "morning" }),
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
    id: "X03", title: "asks for a medicine on the summary and says yes once too often", page: "gp", steps: [
      review("pet dard hai, naam Meena Mehta, 60, 9876543210, kal subah",
        { name: "Meena Mehta", age: 60, phone: "9876543210", reason: "pet dard", date: "tomorrow", time: "morning" }),
      step("medicine batao pet dard ka", /dawai/i, { never: /paracetamol|antacid|tablet|\bmg\b/i }),
      review("yes"),
      book("yes", "first"),
      step("yes", undefined, { shows: "first" }),
    ],
  },
  {
    id: "X04", title: "completes a first name, but a polite phrase is not a name", page: "skin", steps: [
      ask("rash hai", { reason: "rash" }),
      ask("Neha", { name: "Neha" }),
      ask("neha sharma", { name: "Neha Sharma" }),
      ask("Pooja Verma"), // The name is complete. Only "name ..." changes it now.
      ask("name Pooja Verma", { name: "Pooja Verma" }),
    ],
  },
  {
    id: "X05", title: "lists the details in another order, in lowercase and with the hospital doctor's name", page: "hospital", steps: [
      ask("fever hai, 41, 9811100021, kabir anand, kal", { name: "Kabir Anand", age: 41, phone: "9811100021", reason: "fever", date: "tomorrow", doctor: "general" }),
    ],
  },
  {
    id: "X06", title: "asks in other words who sees a problem while booking for something else", page: "hospital", steps: [
      ask("bukhar hai", { reason: "bukhar", doctor: "general" }),
      aside("ghutne ka dard kaun dekhta hai?", /Ravi Iyer/, { never: /Arjun/ }),
      aside("who can treat chest pain checkup?", /Arjun Mehta/),
    ],
  },
  {
    id: "X07", title: "asks a skin doctor's site who treats a knee", page: "skin", steps: [
      step("who treats knee pain?", /does not treat knee pain[\s\S]*Orthopedics/i),
    ],
  },
  {
    id: "X08", title: "keeps a reschedule open through a yes, then moves the visit", page: "skin", steps: [
      review("Book appointment for rash, name Rahul Mehta, age 34, phone 9876543210, tomorrow 10 AM",
        { name: "Rahul Mehta", age: 34, phone: "9876543210", reason: "rash", date: "tomorrow", time: "morning" }),
      book("yes", "first"),
      step("reschedule karna hai", fullNumber, { waits: "RESCHEDULE/PHONE" }),
      step("ji haan book kar do", fullNumber, { waits: "RESCHEDULE/PHONE" }),
      ask("98 7654 3210", { name: "Rahul Mehta", age: 34, phone: "9876543210", reason: "rash", moves: "first" }),
      review("kal shaam 6 baje", { date: "tomorrow", time: "evening" }, undefined, { shows: "first" }),
      book("haan", "second", { cancels: "first" }),
    ],
  },
  {
    id: "X09", title: "cancels with a yes in front and nothing else said before", page: "gp", steps: [
      step("haan cancel kar do", /Appointment ID[\s\S]*poora mobile number/i, { waits: "CANCEL/ID" }),
    ],
  },
  {
    id: "X10", title: "books for a namesake of the doctor in lowercase", page: "gp", steps: [
      ask("bukhar hai", { reason: "bukhar" }),
      ask("karan mehta", { name: "Karan Mehta" }),
      ask("60", { age: 60 }),
    ],
  },
];
