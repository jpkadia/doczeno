// cd backend && node --require tsx/cjs --test tests/chatbot-parsing.unit.ts
// Consent, age, names and privacy of single messages. No server, network or database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { faqTopics, isPositiveConfirmation, parsePatientAge } from "../src/services/chatbot-parser";
import { isSafeWord } from "../src/services/chatbot-safe-words";
import { deidentify } from "../src/services/chatbot-triage.service";
import { matchesReason, narrowReason, storedReason, visitRequest } from "../src/services/chatbot-specialty";

const check = (cases: [string, unknown][], read: (text: string) => unknown) =>
  assert.deepEqual(cases.map(([text]) => [text, read(text)]), cases);

test("a new request is not consent", () => {
  check([
    ["I want to book an appointment", false], ["i want to book appointment", false], ["book appointment", false], ["book an appointment", false],
    ["appointment booking", false], ["want an appointment", false], ["to book slot", false], ["बुक अपॉइंटमेंट", false],
    ["yes", true], ["yes please book it", true], ["yes i want to book this appointment", true], ["ok book it", true], ["book it", true], ["book kar do", true],
    ["book karo", true], ["haan book karo", true], ["ji haan", true], ["👍", true], ["yess", true], ["confirm my appointment", true], ["book this appointment", true],
    ["i confirm", true], ["बुक कर दो", true], ["હા", true], ["બુક કરી દો", true],
  ], isPositiveConfirmation);
});

test("a duration is not an age", () => {
  check([
    ["Age 34, fever, 3 days", { years: 34 }], ["Age 34, 6 months", { years: 34 }], ["fever, 3 days, age 34", { years: 34 }],
    ["Rahul Mehta, 34, 9876543210, fever, 3 days", { years: 34 }], ["Rahul Mehta, 9876543210, fever, 3 days", null], ["34 years, rash 6 months old", { years: 34 }],
    ["Rahul Mehta, 34 years, back pain, 6 months", { years: 34 }], ["rash, 2 weeks", null], ["knee pain, 6 months", null],
    ["6 months old", { years: 0, text: "6 months" }], ["Aarav Shah, 9 months, 9876543210", { years: 0, text: "9 months" }], ["age 6 months", { years: 0, text: "6 months" }],
    ["9 months", { years: 0, text: "9 months" }], ["baby of Priya, 12 days, 9876543210", { years: 0, text: "12 days" }], ["2 mahine ka baccha", { years: 0, text: "2 months" }],
    ["age 34", { years: 34 }], ["Rahul, 34", { years: 34 }],
  ], parsePatientAge);
});

test("only words from a fixed list reach the classifier", () => {
  for (const text of ["my friend rohan patel has unusual tingling", "ravi has unusual tingling", "meri behen neha shah ko neend me chalne ki aadat hai",
    "patient kiran desai ko ajeeb awaaz aati hai", "asha ben ne pag ma ajib khenchan thay chhe", "मेरे भाई रोहन पटेल को नींद में चलने की आदत है",
    "call me at rohan@mail.com about numb toes", "i work at zyntrix and live in surat near ravi tower, toes feel strange"]) {
    assert.doesNotMatch(deidentify(text) ?? "", /rohan|patel|ravi|neha|shah|kiran|desai|asha|zyntrix|surat|mail|रोहन|पटेल/i, text);
  }
  assert.match(deidentify("neend me chalne lagta hai raat ko")!, /neend.*chalne/);
  assert.match(deidentify("mere naakhun tedhe ug rahe hain")!, /naakhun.*tedhe/);
  assert.match(deidentify("i keep having strange tingling in my toes")!, /tingling.*toes/);
  assert.match(deidentify("i have costochondritis")!, /costochondritis/);
  assert.equal(deidentify("rohan patel"), null);
  assert.equal(deidentify("ravi ko zyntrix hai"), null, "nothing medical is left, so nothing is asked");
});

test("common Indian names are not on the word list", () => {
  const names = `aarav aarti aditi aditya ajay akash akshay alka amit amita amrita anand anil anita anjali ankit ankita anu anuj anushka aparna archana arjun arun aruna asha ashish ashok ashwin
    babita bharat bhavesh bhavna bhumi chandni chetan chirag darshan deepa deepak deepika dev devika dhara dharmesh dhruv diksha dilip dinesh divya farhan fatima ganesh gaurav gautam geeta gopal hardik
    harish harsh harshad heena hemant hetal himanshu hitesh imran indira isha ishaan jagdish jaya jayesh jignesh jinal jyoti kabir kajal kalpana kamal kanchan kapil karan karishma kartik kavita kavya ketan khushi kiran
    kishan komal krishna kunal lakshmi lalit lata madhu mahesh manish manisha manoj meena megha mehul mihir mina mohan mohit mukesh naina namrata nandini narendra naresh neelam neeraj neha nikhil nikita nilesh nirav nisha nitin
    om pallavi pankaj paresh parth pooja pradeep pranav prashant pratik preeti priya priyanka radha rahul raj rajesh rakesh raman ramesh rani ravi reena rekha rina ritu riya rohan rohit roshni rupal sachin sahil sakshi samir sandeep
    sangeeta sanjay sapna sarita satish savita seema shanti sheetal shilpa shivam shreya shruti shweta simran sneha sohan sonal sonia suhani sumit suman sunil sunita suresh sushma swati tanvi tara tejas trupti tushar uday uma urmila usha
    vaishali vandana varsha varun vidya vijay vikas vikram vinay vinod vipul vishal vivek yash yogesh zara patel shah mehta desai sharma verma gupta singh kumar kadiya modi joshi trivedi pandya parmar solanki chauhan rathod makwana
    vaghela gandhi reddy nair iyer khan ansari shaikh sheikh pathan qureshi yadav mishra tiwari pandey dubey chaudhary thakur bhatt dave rana jadeja zala chavda surat ahmedabad mumbai delhi rajkot vadodara`.split(/\s+/);
  assert.deepEqual(names.filter(name => isSafeWord(name)), []);
});

test("every problem must fit the doctor", () => {
  const skin = "Dermatology";
  for (const text of ["rash and toothache", "rash and knee pain", "rash and fever"]) assert.equal(matchesReason(skin, visitRequest(text).reason!), false, text);
  assert.ok(matchesReason(skin, visitRequest("rash and acne").reason!));
  assert.ok(matchesReason("General Physician", visitRequest("fever and headache").reason!));
  const both = visitRequest("rash and toothache").reason!;
  const { reason, rest } = narrowReason(both, c => c.departments.includes(skin));
  assert.equal(reason?.notes, "rash");
  assert.deepEqual(rest.map(c => c.text), ["toothache"]);
  assert.deepEqual(narrowReason(storedReason("rash, toothache, follow-up")!, c => c.departments.includes(skin)).reason?.notes, "rash, follow-up");
});

test("surgery stays part of the reason", () => {
  for (const [text, notes] of [["rash surgery", "rash surgery"], ["surgery for hernia", "hernia surgery"], ["knee surgery", "knee surgery"], ["ghutne ka operation", "ghutne ka operation"],
    ["surgery", "surgery"], ["rash and surgery", "rash, surgery"]] as const) {
    const reason = visitRequest(text).reason;
    assert.equal(reason?.notes, notes, text);
    assert.deepEqual(storedReason(notes)?.conditions, reason?.conditions, text);
    assert.equal(matchesReason("Psychiatry", reason!), false, text);
  }
  assert.ok(visitRequest("knee surgery").reason!.conditions[0]!.serviceTitles);
  // Talking about a procedure is a normal visit.
  for (const text of ["root canal consultation", "consultation for root canal", "knee replacement follow up", "knee surgery follow up"]) {
    const reason = visitRequest(text).reason!;
    assert.equal(reason.conditions.length, 1, text);
    assert.equal(reason.conditions[0]!.serviceTitles, undefined, text);
    assert.deepEqual(storedReason(reason.notes)?.conditions, reason.conditions, text);
  }
});

test("gender questions", () => {
  for (const text of ["Female skin specialist?", "lady dermatologist hai?", "female cardiologist available?", "lady doctor hai?", "is there a female doctor for skin?", "mahila doctor"]) {
    assert.ok(faqTopics(text).includes("gender"), text);
  }
  for (const text of ["male infertility specialist", "female pattern hair loss", "female patient, rash", "ladies problem"]) assert.ok(!faqTopics(text).includes("gender"), text);
});
