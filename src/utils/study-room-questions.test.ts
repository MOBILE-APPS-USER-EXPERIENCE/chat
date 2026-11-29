/** @jest-environment node */

import type { OutboxRow, RawMessage } from "../storage/types";
import {
  buildQuestionActionText,
  isActionMessageText,
  parseQuestionActionText,
} from "./message-actions";
import { collectQuestions, failedQuestionActions } from "./study-room-questions";

const ANNA = "annait01";
const BEN = "benit02";
const CARA = "carait03";

function message(patch: Partial<RawMessage> = {}): RawMessage {
  return {
    id: 1,
    chatId: 7,
    userid: ANNA,
    userNick: null,
    userFullname: null,
    userHash: null,
    serverTime: null,
    sentAt: 1,
    receivedAt: 1,
    important: false,
    text: "Wie geht Aufgabe 3?",
    photoId: null,
    fileId: null,
    position: null,
    ...patch,
  };
}

function row(patch: Partial<OutboxRow> = {}): OutboxRow {
  return {
    chatId: 7,
    text: "x",
    important: false,
    photoUri: null,
    fileUri: null,
    position: null,
    clientMessageId: "c1",
    status: "pending",
    attempts: 0,
    nextRetryAt: null,
    lastError: null,
    createdAt: 1,
    ...patch,
  };
}

const action = (id: number, userid: string, text: string) => message({ id, userid, text });

describe("question formats", () => {
  it("builds and parses all four events", () => {
    expect(buildQuestionActionText("question", 4)).toBe("[question:4]");
    expect(buildQuestionActionText("unquestion", 4)).toBe("[unquestion:4]");
    expect(buildQuestionActionText("upvote", 4)).toBe("[upvote:4]");
    expect(buildQuestionActionText("unvote", 4)).toBe("[unvote:4]");
    expect(parseQuestionActionText("[upvote:12] ")).toEqual({ type: "upvote", targetId: 12 });
    expect(parseQuestionActionText("[unquestion:3]")).toEqual({ type: "unquestion", targetId: 3 });
  });

  it("ignores other text", () => {
    expect(parseQuestionActionText("[upvote:x]")).toBeNull();
    expect(parseQuestionActionText("[upvote:4] danke")).toBeNull();
    expect(parseQuestionActionText("Hallo [upvote:4]")).toBeNull();
    expect(parseQuestionActionText(null)).toBeNull();
  });

  it("treats the events as hidden action messages", () => {
    expect(isActionMessageText("[question:1]")).toBe(true);
    expect(isActionMessageText("[unvote:1]")).toBe(true);
    expect(isActionMessageText("Frage: [x]")).toBe(false);
  });
});

describe("collectQuestions", () => {
  it("returns nothing without questions", () => {
    expect(collectQuestions([message()], ANNA)).toEqual([]);
  });

  it("counts a question only when its author marks it", () => {
    const result = collectQuestions([
      message({ id: 1, userid: ANNA }),
      action(2, BEN, "[question:1]"),
      message({ id: 3, userid: BEN, text: "Meine Frage" }),
      action(4, BEN, "[question:3]"),
    ], CARA);
    expect(result.map((q) => q.message.id)).toEqual([3]);
  });

  it("takes the newest question state of the author", () => {
    const result = collectQuestions([
      message({ id: 1 }),
      action(2, ANNA, "[question:1]"),
      action(3, ANNA, "[unquestion:1]"),
    ], ANNA);
    expect(result).toEqual([]);
  });

  it("counts only the newest vote per person and no own votes", () => {
    const [question] = collectQuestions([
      message({ id: 1, userid: ANNA }),
      action(2, ANNA, "[question:1]"),
      action(3, BEN, "[upvote:1]"),
      action(4, BEN, "[upvote:1]"),
      action(5, CARA, "[upvote:1]"),
      action(6, CARA, "[unvote:1]"),
      action(7, ANNA, "[upvote:1]"),
    ], BEN);
    expect(question.votes).toBe(1);
    expect(question.votedBySelf).toBe(true);
    expect(question.isOwn).toBe(false);
  });

  it("compares users case-insensitively", () => {
    const [question] = collectQuestions([
      message({ id: 1, userid: "ANNAIT01" }),
      action(2, ANNA, "[question:1]"),
      action(3, "BENIT02", "[upvote:1]"),
    ], BEN);
    expect(question.votedBySelf).toBe(true);
    expect(question.isOwn).toBe(false);
  });

  it("sorts by votes, ties by the older question", () => {
    const result = collectQuestions([
      message({ id: 1, userid: ANNA }),
      message({ id: 2, userid: BEN }),
      message({ id: 3, userid: CARA }),
      action(4, ANNA, "[question:1]"),
      action(5, BEN, "[question:2]"),
      action(6, CARA, "[question:3]"),
      action(7, ANNA, "[upvote:3]"),
    ], ANNA);
    expect(result.map((q) => q.message.id)).toEqual([3, 1, 2]);
  });

  it("drops deleted questions and shows the newest edit text", () => {
    const result = collectQuestions([
      message({ id: 1, text: "alt" }),
      message({ id: 2, text: "weg" }),
      action(3, ANNA, "[question:1]"),
      action(4, ANNA, "[question:2]"),
      action(5, ANNA, "[edit:1] neu"),
      action(6, ANNA, "[delete:2]"),
    ], ANNA);
    expect(result.map((q) => [q.message.id, q.message.text])).toEqual([[1, "neu"]]);
  });

  it("ignores events that are older than or point at unknown or action messages", () => {
    const result = collectQuestions([
      action(1, ANNA, "[question:5]"),
      message({ id: 5 }),
      action(6, ANNA, "[question:99]"),
      action(7, ANNA, "[question:6]"),
    ], ANNA);
    expect(result).toEqual([]);
  });

  it("counts pending and offline outbox events at once, but not failed ones", () => {
    const stored = [
      message({ id: 1, userid: ANNA }),
      action(2, ANNA, "[question:1]"),
      action(3, BEN, "[upvote:1]"),
    ];
    const pending = collectQuestions(stored, BEN, [row({ text: "[unvote:1]", status: "sending" })]);
    expect(pending[0].votes).toBe(0);
    const offline = collectQuestions(stored, BEN, [
      row({ text: "[unvote:1]", status: "failed", lastError: "offline" }),
    ]);
    expect(offline[0].votes).toBe(0);
    const failed = collectQuestions(stored, BEN, [
      row({ text: "[unvote:1]", status: "failed", lastError: "Serverfehler" }),
    ]);
    expect(failed[0].votes).toBe(1);
  });

  it("lets the author mark a question from the outbox", () => {
    const result = collectQuestions([message({ id: 1 })], ANNA, [row({ text: "[question:1]" })]);
    expect(result).toHaveLength(1);
    expect(result[0].isOwn).toBe(true);
  });
});

describe("failedQuestionActions", () => {
  it("returns failed question and vote rows only, not offline ones", () => {
    const rows = [
      row({ clientMessageId: "a", text: "[upvote:1]", status: "failed" }),
      row({ clientMessageId: "o", text: "[upvote:1]", status: "failed", lastError: "offline" }),
      row({ clientMessageId: "b", text: "[upvote:1]", status: "pending" }),
      row({ clientMessageId: "c", text: "Hallo", status: "failed" }),
    ];
    expect(failedQuestionActions(rows).map((r) => r.clientMessageId)).toEqual(["a"]);
  });
});
