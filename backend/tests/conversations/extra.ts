/**
 * Not part of the 75. X01 closes a gap that was found by breaking the bot on purpose.
 * X02 and X03 check the endings of D34 and E13, which those chats cannot reach while their first problem exists.
 */
import { ask, book, review, step, type Conversation } from "../helpers/conversation";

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
];
