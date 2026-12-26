import { randomInt } from "node:crypto";

// No 0/O, 1/I/L or U: the ID is read out on the phone and typed by hand.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const block = "[" + ALPHABET + "]{4}";
const exact = new RegExp("^DZ" + block + block + "$");
const inText = new RegExp("(?<![A-Z0-9])DZ[\\s-]?(" + block + ")[\\s-]?(" + block + ")(?![A-Z0-9])", "i");

/** Random public reference such as DZ-7K4M-9QXT. It reveals no date, count, phone or name. */
export function generateAppointmentId(): string {
  let id = "";
  for (let i = 0; i < 8; i++) id += ALPHABET[randomInt(ALPHABET.length)];
  return "DZ-" + id.slice(0, 4) + "-" + id.slice(4);
}

/** Finds a DZ reference anywhere in a message, however it was spaced or cased. */
export function findAppointmentId(text: string): string | null {
  const match = text.match(inText);
  return match ? ("DZ-" + match[1] + "-" + match[2]).toUpperCase() : null;
}

/** Stored forms that the typed ID may refer to: the DZ format, or older DDMMYYYYn / APT- IDs. */
export function appointmentIdVariants(typed: string): string[] {
  const clean = typed.trim().toUpperCase().slice(0, 40);
  const compact = clean.replace(/[\s-]/g, "");
  const reference = exact.test(compact) ? compact : exact.test("DZ" + compact) ? "DZ" + compact : null;
  if (reference) return ["DZ-" + reference.slice(2, 6) + "-" + reference.slice(6)];
  const legacy = clean.replace(/^APT-/, "");
  return [...new Set([typed.trim().slice(0, 40), clean, legacy, "APT-" + legacy])].filter(Boolean);
}
