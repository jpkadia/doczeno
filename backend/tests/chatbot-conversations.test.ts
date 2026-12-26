import { beforeAll, describe, expect, it } from "vitest";
import type { Application } from "express";
import { createApp } from "@/app";
import { difficult } from "./conversations/difficult";
import { everyday } from "./conversations/everyday";
import { extra } from "./conversations/extra";
import { play, type Conversation } from "./helpers/conversation";

const conversations = [...everyday, ...difficult];
let app: Application;
beforeAll(() => { app = createApp(); });

// Removing or shortening a conversation must be a decision, not an accident.
it("holds all 75 conversations with 442 messages", () => {
  expect(new Set(conversations.map(c => c.id)).size).toBe(75);
  expect(conversations.flatMap(c => c.steps)).toHaveLength(442);
});

const run = (list: Conversation[]) => it.each(list.map(c => [c.id, c.title, c] as const))("%s: %s", async (_id, _title, conversation) => {
  const problems = await play(app, conversation);
  if (problems.length) expect.fail(problems.join("\n"));
});

describe("patient conversations", () => { run(conversations); });
describe("additional conversations", () => { run(extra); });
