import { decodeText, validateEvent } from "./codec";
import { parseChatHeader, tagKey, normalizeTag } from "./header";
import type {
  ChatHeader,
  ChatKind,
  DecodedEnvelopeEvent,
  Participation,
  ProjectChatInput,
  ProjectChatResult,
  ProjectionRow,
  TimelineItem,
  KnownEnvelopeEvent,
} from "./types";

interface PreparedRow {
  row: ProjectionRow;
  source: "event" | "plain" | "legacy";
  decoded?: DecodedEnvelopeEvent;
  event?: KnownEnvelopeEvent;
  hidden?: boolean;
}

interface MessageState {
  item: TimelineItem;
  author: string;
  deleted: boolean;
  edited: boolean;
}

interface ResolvedTarget {
  serverId: number;
  eventId: string | null;
  message: MessageState | null;
}

function isCompatibleKind(kind: ChatKind, directchat: boolean): boolean {
  return (kind === "direct") === directchat;
}

function decodeLegacyText(text: string): string {
  return text.replace(/&#34;/g, "\"").replace(/&#39;/g, "'");
}

function rowAuthor(row: ProjectionRow): string {
  return row.author.toLowerCase();
}

function eventIdKey(author: string, id: string): string {
  return `${author}\u0000${id}`;
}

function targetKey(target: ResolvedTarget): string {
  return target.eventId ?? `m${target.serverId}`;
}

function preferenceSlot(chatId: number | undefined): string {
  return chatId === undefined ? "" : String(chatId);
}

function makeHeader(kind: ChatKind, moderation: boolean | undefined): ChatHeader {
  return { kind, moderation: moderation === true };
}

export function projectChat(input: ProjectChatInput): ProjectChatResult {
  const rows = [...input.rows].sort((left, right) => left.serverId - right.serverId);
  const owner = input.chat.ownerUserid?.toLowerCase() ?? null;
  const participants = new Set(input.participants.map((participant) => participant.toLowerCase()));
  const counters = { undecodable: 0, newerVersion: 0, unknownType: 0, rejected: 0, duplicates: 0 };
  const headerCandidate = input.chat.id === 0 ? null : parseChatHeader(input.chat.name);
  const validHeader = headerCandidate && isCompatibleKind(headerCandidate.header.kind, input.chat.directchat)
    ? headerCandidate
    : null;
  const prepared: PreparedRow[] = rows.map((row) => ({ row, source: "legacy" }));
  let mode: "foreign" | "strict" = validHeader ? "strict" : "foreign";
  let header: ChatHeader | null = validHeader?.header ?? null;
  let displayName = validHeader?.display ?? input.chat.name;
  let startServerId: number | null = validHeader ? rows[0]?.serverId ?? null : null;

  if (!validHeader && input.chat.id !== 0 && owner !== null) {
    let upgradeIndex = -1;
    for (let index = 0; index < rows.length; index += 1) {
      const text = rows[index].text;
      if (text === null) continue;
      const decoded = decodeText(text);
      if (!decoded.ok || decoded.event.type !== "chat.upgrade") continue;
      const valid = validateEvent(decoded.event);
      if (!valid.ok || !valid.known || valid.event.type !== "chat.upgrade") continue;
      const author = rowAuthor(rows[index]);
      if (author !== owner || !isCompatibleKind(valid.event.payload.kind, input.chat.directchat)) continue;
      upgradeIndex = index;
      header = makeHeader(valid.event.payload.kind, valid.event.payload.moderation);
      displayName = input.chat.name;
      startServerId = rows[index].serverId;
      break;
    }
    if (upgradeIndex >= 0) mode = "strict";
  }

  if (mode === "foreign") {
    const timeline = rows.map((row): TimelineItem => ({
      serverId: row.serverId,
      kind: "message",
      author: rowAuthor(row),
      eventId: null,
      source: "legacy",
      participation: rowAuthor(row) === owner || participants.has(rowAuthor(row)) ? "verified" : "outsider",
      text: row.text === null ? "" : decodeLegacyText(row.text),
      edited: false,
      deleted: false,
      replyTo: null,
    }));
    return {
      mode,
      header: null,
      startServerId: null,
      displayName,
      timeline,
      reactions: {},
      tags: {},
      preferences: {},
      counters,
    };
  }

  const strictStartIndex = validHeader ? 0 : rows.findIndex((row) => row.serverId === startServerId);
  const seen = new Set<string>();
  const eventRows: PreparedRow[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (index < strictStartIndex) continue;
    if (row.text === null || !/^cc\d+\./.test(row.text)) {
      prepared[index] = { row, source: "plain" };
      continue;
    }
    const decoded = decodeText(row.text);
    if (!decoded.ok) {
      if (decoded.reason === "newer_version") {
        counters.newerVersion += 1;
        prepared[index] = { row, source: "event" };
      } else {
        counters.undecodable += 1;
        prepared[index] = { row, source: "event" };
      }
      continue;
    }

    const author = rowAuthor(row);
    const dedupeKey = eventIdKey(author, decoded.event.id);
    if (seen.has(dedupeKey)) {
      counters.duplicates += 1;
      prepared[index] = { row, source: "event", hidden: true };
      continue;
    }
    seen.add(dedupeKey);
    const validated = validateEvent(decoded.event);
    if (!validated.ok) {
      counters.rejected += 1;
      prepared[index] = { row, source: "event", decoded: decoded.event };
      continue;
    }
    if (!validated.known) {
      counters.unknownType += 1;
      prepared[index] = { row, source: "event", decoded: decoded.event };
      continue;
    }
    const entry: PreparedRow = { row, source: "event", decoded: decoded.event, event: validated.event };
    prepared[index] = entry;
    eventRows.push(entry);
  }

  const eventIdRows = new Map<string, PreparedRow>();
  for (const entry of prepared) {
    if (entry.decoded) {
      const existing = eventIdRows.get(entry.decoded.id);
      if (!existing || existing.row.serverId > entry.row.serverId) {
        eventIdRows.set(entry.decoded.id, entry);
      }
    }
  }

  const intervals = new Map<string, { start: number; end: number | null }[]>();
  const openIntervals = new Map<string, number>();
  const acceptedMembershipRows = new Set<number>();
  for (const entry of eventRows) {
    if (entry.event?.type === "joined") {
      const author = rowAuthor(entry.row);
      if (!openIntervals.has(author)) {
        openIntervals.set(author, entry.row.serverId);
        acceptedMembershipRows.add(entry.row.serverId);
        const userIntervals = intervals.get(author) ?? [];
        userIntervals.push({ start: entry.row.serverId, end: null });
        intervals.set(author, userIntervals);
      }
    } else if (entry.event?.type === "left") {
      const author = rowAuthor(entry.row);
      const start = openIntervals.get(author);
      if (start !== undefined) {
        acceptedMembershipRows.add(entry.row.serverId);
        const userIntervals = intervals.get(author);
        const activeInterval = userIntervals?.[userIntervals.length - 1];
        if (activeInterval) activeInterval.end = entry.row.serverId;
        openIntervals.delete(author);
      }
    }
  }

  const participationAt = (author: string, serverId: number): Participation => {
    if (author === owner || participants.has(author)) return "verified";
    const joined = intervals.get(author)?.some((interval) =>
      interval.start <= serverId && (interval.end === null || serverId <= interval.end),
    );
    return joined ? "unverified" : "outsider";
  };

  const resolveTarget = (reference: string, beforeServerId: number): ResolvedTarget | null => {
    let target: PreparedRow | undefined;
    if (/^m\d+$/.test(reference)) {
      const serverId = Number(reference.slice(1));
      target = prepared.find((entry) =>
        entry.row.serverId === serverId && entry.source !== "event" &&
        entry.row.serverId < beforeServerId,
      );
    } else {
      const entry = eventIdRows.get(reference);
      if (entry && entry.row.serverId < beforeServerId) target = entry;
    }
    if (!target || target.source === "event" && target.event?.type !== "message") return null;
    const message = messages.get(target.row.serverId) ?? null;
    if (target.source === "event" && (!message || message.item.kind !== "message")) return null;
    return { serverId: target.row.serverId, eventId: target.decoded?.id ?? null, message };
  };

  const timeline: TimelineItem[] = [];
  const messages = new Map<number, MessageState>();
  const reactionsState = new Map<string, Map<string, Map<string, boolean>>>();
  const tagsState = new Map<string, Map<string, { display: string; active: boolean }>>();
  const preferences: Record<string, Record<string, unknown>> = {};
  let latestOwnerName: string | null = null;
  for (const entry of prepared) {
    const { row } = entry;
    if (row.serverId < (startServerId ?? 0)) {
      const author = rowAuthor(row);
      timeline.push({
        serverId: row.serverId, kind: "message", author, eventId: null,
        source: "legacy", participation: author === owner || participants.has(author) ? "verified" : "outsider",
        text: row.text === null ? "" : decodeLegacyText(row.text), edited: false, deleted: false, replyTo: null,
      });
      continue;
    }
    if (entry.source === "plain") {
      const participation = participationAt(rowAuthor(row), row.serverId);
      const item: TimelineItem = {
        serverId: row.serverId, kind: "message", author: rowAuthor(row), eventId: null,
        source: "plain", participation, text: row.text ?? "", edited: false, deleted: false, replyTo: null,
        ...(participation === "outsider" ? {} : { displayLabel: "Fremd-Client, nicht verifiziert" }),
      };
      timeline.push(item);
      messages.set(row.serverId, { item, author: rowAuthor(row), deleted: false, edited: false });
      continue;
    }
    if (entry.hidden) continue;
    if (!entry.decoded) {
      const isNewer = row.text !== null && /^cc\d+\./.test(row.text) && /^cc(?!1\.)\d+\./.test(row.text);
      timeline.push({
        serverId: row.serverId, kind: isNewer ? "newer-version" : "unreadable",
        author: rowAuthor(row), eventId: null, source: "event",
        participation: participationAt(rowAuthor(row), row.serverId),
      });
      continue;
    }
    if (!entry.event) continue;
    const event = entry.event;
    const author = rowAuthor(row);
    const participation = participationAt(author, row.serverId);
    if (header?.kind === "personal" && event.type !== "preference.set") {
      counters.rejected += 1;
      continue;
    }
    if (event.type === "chat.upgrade") continue;
    if (event.type === "preference.set" && header?.kind !== "personal") continue;
    if (
      event.type === "preference.set" &&
      (author !== owner || input.selfUserid?.toLowerCase() !== owner)
    ) {
      counters.rejected += 1;
      continue;
    }
    if (event.type === "message") {
      if (event.payload.replyTo && !resolveTarget(event.payload.replyTo.eventId, row.serverId)) {
        counters.rejected += 1;
        continue;
      }
      const item: TimelineItem = {
        serverId: row.serverId, kind: "message", author, eventId: event.id,
        source: "event", participation, text: event.payload.text, edited: false, deleted: false,
        replyTo: event.payload.replyTo?.eventId ?? null,
      };
      timeline.push(item);
      messages.set(row.serverId, { item, author, deleted: false, edited: false });
      continue;
    }
    if (event.type === "edit" || event.type === "delete" || event.type === "reaction" || event.type === "tag") {
      const reference = event.payload.target;
      const target = resolveTarget(reference, row.serverId);
      if (!target) {
        counters.rejected += 1;
        continue;
      }
      const targetKeyValue = targetKey(target);
      if (event.type === "edit") {
        if (!target.message || target.message.author !== author || target.message.deleted) {
          if (!target.message || target.message.author !== author) counters.rejected += 1;
          continue;
        }
        target.message.item.text = event.payload.text;
        target.message.item.edited = true;
        target.message.edited = true;
      } else if (event.type === "delete") {
        if (!target.message || (target.message.author !== author && !(author === owner && header?.moderation))) {
          counters.rejected += 1;
          continue;
        }
        target.message.deleted = true;
        target.message.item.deleted = true;
        target.message.item.text = "Nachricht gelöscht";
      } else if (event.type === "reaction") {
        if (participation === "outsider") {
          counters.rejected += 1;
          continue;
        }
        const byAuthor = reactionsState.get(targetKeyValue) ?? new Map<string, Map<string, boolean>>();
        const byEmoji = byAuthor.get(author) ?? new Map<string, boolean>();
        byEmoji.set(event.payload.emoji, event.payload.active);
        byAuthor.set(author, byEmoji);
        reactionsState.set(targetKeyValue, byAuthor);
      } else {
        if (participation === "outsider") {
          counters.rejected += 1;
          continue;
        }
        const display = normalizeTag(event.payload.tag);
        const key = tagKey(display);
        const targetTags = tagsState.get(targetKeyValue) ?? new Map<string, { display: string; active: boolean }>();
        const currentActiveCount = [...targetTags.values()].filter((tag) => tag.active).length;
        const previous = targetTags.get(key);
        if (event.payload.active && !previous?.active && currentActiveCount >= 20) {
          counters.rejected += 1;
          continue;
        }
        targetTags.set(key, { display, active: event.payload.active });
        tagsState.set(targetKeyValue, targetTags);
      }
      continue;
    }
    if (event.type === "chat.rename") {
      if (author !== owner) {
        counters.rejected += 1;
        continue;
      }
      latestOwnerName = event.payload.name;
      timeline.push({
        serverId: row.serverId, kind: "system", author, eventId: event.id, source: "event",
        participation, systemEvent: "chat.rename", renamedTo: event.payload.name,
      });
      continue;
    }
    if (event.type === "joined" || event.type === "left") {
      if (!acceptedMembershipRows.has(row.serverId)) continue;
      timeline.push({
        serverId: row.serverId, kind: "system", author, eventId: event.id, source: "event",
        participation, systemEvent: event.type,
      });
      continue;
    }
    if (event.type === "preference.set") {
      const slots = preferences[event.payload.key] ?? {};
      slots[preferenceSlot(event.payload.chatId)] = event.payload.value;
      preferences[event.payload.key] = slots;
    }
  }

  const reactions: Record<string, Record<string, string[]>> = {};
  for (const [target, byAuthor] of reactionsState) {
    const output: Record<string, string[]> = {};
    for (const [author, byEmoji] of byAuthor) {
      for (const [emoji, active] of byEmoji) {
        if (active) {
          const authors = output[emoji] ?? [];
          authors.push(author);
          output[emoji] = authors;
        }
      }
    }
    for (const authors of Object.values(output)) authors.sort();
    reactions[target] = output;
  }

  const tags: Record<string, { key: string; display: string }[]> = {};
  for (const [target, byTag] of tagsState) {
    tags[target] = [...byTag.entries()]
      .filter(([, state]) => state.active)
      .map(([key, state]) => ({ key, display: state.display }))
      .sort((left, right) => left.key < right.key ? -1 : left.key > right.key ? 1 : 0);
  }

  timeline.sort((left, right) => left.serverId - right.serverId);
  for (let index = 0; index < timeline.length;) {
    const item = timeline[index];
    if (item.participation !== "outsider" || item.kind !== "message" || item.source === "legacy") {
      index += 1;
      continue;
    }
    const groupStart = index;
    while (
      index < timeline.length &&
      timeline[index].kind === "message" &&
      timeline[index].participation === "outsider"
    ) {
      index += 1;
    }
    const group = { id: timeline[groupStart].serverId, count: index - groupStart };
    for (let groupIndex = groupStart; groupIndex < index; groupIndex += 1) {
      timeline[groupIndex].outsiderGroup = group;
    }
  }

  if (latestOwnerName !== null) displayName = latestOwnerName;
  return { mode, header, startServerId, displayName, timeline, reactions, tags, preferences, counters };
}
