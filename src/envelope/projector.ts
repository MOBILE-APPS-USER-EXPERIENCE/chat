import { decodeText, validateEvent } from "./codec";
import { chatHeaderOf, normalizeTag, tagKey } from "./header";
import type {
  DecodedEnvelopeEvent,
  ForumPost,
  KnownEnvelopeEvent,
  MainChatMediaEvent,
  MessageAttachment,
  MessagePayload,
  Participation,
  ProjectChatInput,
  ProjectChatResult,
  ProjectionRow,
  ReminderState,
  TimelineItem,
} from "./types";

type PreparedRow =
  | { row: ProjectionRow; kind: "skip"; decoded?: DecodedEnvelopeEvent }
  | { row: ProjectionRow; kind: "unreadable" | "newer-version" }
  | { row: ProjectionRow; kind: "event"; decoded: DecodedEnvelopeEvent;
      event: Exclude<KnownEnvelopeEvent, MainChatMediaEvent | { type: "chat.image" }> };

interface MessageState {
  item: TimelineItem;
  author: string;
  deleted: boolean;
}

interface ResolvedTarget {
  serverId: number;
  message: MessageState;
}

function rowAuthor(row: ProjectionRow): string {
  return row.author.toLowerCase();
}

function eventIdKey(author: string, id: string): string {
  return `${author}\u0000${id}`;
}

function preferenceSlot(chatId: number | undefined): string {
  return chatId === undefined ? "" : String(chatId);
}

function messageAttachments(
  row: ProjectionRow,
  names: MessagePayload["attachments"],
): MessageAttachment[] {
  const attachments: MessageAttachment[] = [];
  if (row.photoId || names?.photo) {
    attachments.push({ kind: "photo", name: names?.photo ?? "Bild.png", serverId: row.photoId ?? undefined });
  }
  if (row.fileId || names?.file) {
    attachments.push({ kind: "file", name: names?.file ?? "Datei", serverId: row.fileId ?? undefined });
  }
  return attachments;
}

export function projectChat(input: ProjectChatInput): ProjectChatResult {
  const counters = { undecodable: 0, newerVersion: 0, unknownType: 0, rejected: 0, duplicates: 0, plain: 0 };
  const header = chatHeaderOf(input.chat);
  if (header === null) {
    return {
      header: null,
      displayName: input.chat.name,
      timeline: [],
      forumPosts: [],
      reactions: {},
      readMarkers: {},
      tags: {},
      questions: [],
      votes: {},
      forumVotes: {},
      reminders: [],
      preferences: {},
      admins: [],
      settings: {},
      userMetadata: {},
      counters,
    };
  }

  const rows = [...input.rows].sort((left, right) => left.serverId - right.serverId);
  const owner = input.chat.ownerUserid?.toLowerCase() ?? null;
  const participants = new Set(input.participants.map((participant) => participant.toLowerCase()));
  const admins = new Set<string>();
  if (header.kind === "system" && header.purpose === "admin" && owner !== null) admins.add(owner);

  // Pass 1: classify every row. Plain rows are hidden and counted (ADR-011).
  const prepared: PreparedRow[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.text === null || !/^cc\d+\./.test(row.text)) {
      counters.plain += 1;
      prepared.push({ row, kind: "skip" });
      continue;
    }
    const decoded = decodeText(row.text);
    if (!decoded.ok) {
      if (decoded.reason === "newer_version") {
        counters.newerVersion += 1;
        prepared.push({ row, kind: "newer-version" });
      } else {
        counters.undecodable += 1;
        prepared.push({ row, kind: "unreadable" });
      }
      continue;
    }
    const dedupeKey = eventIdKey(rowAuthor(row), decoded.event.id);
    if (seen.has(dedupeKey)) {
      counters.duplicates += 1;
      prepared.push({ row, kind: "skip" });
      continue;
    }
    seen.add(dedupeKey);
    const validated = validateEvent(decoded.event);
    if (!validated.ok) {
      counters.rejected += 1;
      prepared.push({ row, kind: "skip", decoded: decoded.event });
      continue;
    }
    if (!validated.known) {
      counters.unknownType += 1;
      prepared.push({ row, kind: "skip", decoded: decoded.event });
      continue;
    }
    if (validated.event.type === "gallery.add" ||
      validated.event.type === "gallery.remove" || validated.event.type === "profile.image") {
      counters.rejected += 1;
      prepared.push({ row, kind: "skip" });
      continue;
    }
    if (validated.event.type === "chat.image") {
      if (header.kind !== "group" || rowAuthor(row) !== owner) counters.rejected += 1;
      prepared.push({ row, kind: "skip" });
      continue;
    }
    prepared.push({ row, kind: "event", decoded: decoded.event, event: validated.event });
  }

  // An event id resolves to the row with the lowest server id carrying it.
  const eventIdRows = new Map<string, number>();
  for (const entry of prepared) {
    if ((entry.kind === "skip" || entry.kind === "event") && entry.decoded !== undefined) {
      if (!eventIdRows.has(entry.decoded.id)) eventIdRows.set(entry.decoded.id, entry.row.serverId);
    }
  }

  // Membership intervals (section 6.2).
  const intervals = new Map<string, { start: number; end: number | null }[]>();
  const openIntervals = new Map<string, number>();
  const acceptedMembershipRows = new Set<number>();
  for (const entry of prepared) {
    if (entry.kind !== "event") continue;
    const author = rowAuthor(entry.row);
    if (entry.event.type === "joined") {
      if (!openIntervals.has(author)) {
        openIntervals.set(author, entry.row.serverId);
        acceptedMembershipRows.add(entry.row.serverId);
        const userIntervals = intervals.get(author) ?? [];
        userIntervals.push({ start: entry.row.serverId, end: null });
        intervals.set(author, userIntervals);
      }
    } else if (entry.event.type === "left") {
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

  const timeline: TimelineItem[] = [];
  const messages = new Map<number, MessageState>();
  const posts = new Map<number, { post: ForumPost; deleted: boolean; gone: boolean }>();

  const resolveTarget = (reference: string, beforeServerId: number): ResolvedTarget | null => {
    const serverId = eventIdRows.get(reference);
    if (serverId === undefined || serverId >= beforeServerId) return null;
    const message = messages.get(serverId);
    return message ? { serverId, message } : null;
  };

  const reactionsState = new Map<string, Map<string, Map<string, boolean>>>();
  const readMarkers: Record<string, number> = {};
  const advanceReadMarker = (author: string, serverId: number): void => {
    readMarkers[author] = Math.max(readMarkers[author] ?? 0, serverId);
  };
  const tagsState = new Map<string, Map<string, { display: string; active: boolean }>>();
  const questionsState = new Map<string, { active: boolean; message: MessageState; serverId: number }>();
  const votesState = new Map<string, Map<string, 1 | -1 | null>>();
  const remindersState = new Map<string, ReminderState & { deleted: boolean }>();
  const preferences: Record<string, Record<string, unknown>> = {};
  const settingsState = new Map<string, unknown>();
  const userMetadataState = new Map<string, { status?: string; bio?: string; avatarPhotoId?: string | null }>();
  let latestOwnerName: string | null = null;

  // Pass 2: apply events in ascending order.
  for (const entry of prepared) {
    const { row } = entry;
    if (entry.kind === "skip") continue;
    const author = rowAuthor(row);
    const participation = participationAt(author, row.serverId);
    if (entry.kind !== "event") {
      timeline.push({
        serverId: row.serverId, kind: entry.kind, author, eventId: null, participation,
      });
      continue;
    }
    const event = entry.event;

    if (event.type === "lobby.join") {
      counters.unknownType += 1;
      continue;
    }
    if (header.kind === "personal" && event.type !== "preference.set") {
      counters.rejected += 1;
      continue;
    }
    if (event.type === "role.grant" || event.type === "role.revoke") {
      if (header.kind !== "system" || header.purpose !== "admin" || !admins.has(author) ||
        (event.type === "role.revoke" && event.payload.userid === owner)) {
        counters.rejected += 1;
        continue;
      }
      if (event.type === "role.grant") admins.add(event.payload.userid);
      else admins.delete(event.payload.userid);
      continue;
    }
    if (event.type === "registry.set") {
      const validator = input.registeredSettings?.[event.payload.key];
      if (header.kind !== "system" || header.purpose !== "admin" || !admins.has(author) ||
        validator === undefined || !validator(event.payload.value)) {
        counters.rejected += 1;
        continue;
      }
      settingsState.set(event.payload.key, event.payload.value);
      continue;
    }
    if (event.type === "profile.set") {
      if (header.kind !== "system" || header.purpose !== "profiles") {
        counters.rejected += 1;
        continue;
      }
      const metadata = userMetadataState.get(author) ?? {};
      metadata[event.payload.key] = event.payload.value;
      userMetadataState.set(author, metadata);
      continue;
    }
    if (event.type === "avatar") {
      const removing = event.payload.remove === true;
      if (header.kind !== "system" || header.purpose !== "profiles" ||
        (!removing && (typeof row.photoId !== "string" || row.photoId.length === 0))) {
        counters.rejected += 1;
        continue;
      }
      const metadata = userMetadataState.get(author) ?? {};
      if (removing) metadata.avatarPhotoId = null;
      else if (typeof row.photoId === "string") metadata.avatarPhotoId = row.photoId;
      userMetadataState.set(author, metadata);
      continue;
    }
    if (event.type === "preference.set") {
      if (header.kind !== "personal") continue;
      if (author !== owner || input.selfUserid?.toLowerCase() !== owner) {
        counters.rejected += 1;
        continue;
      }
      const slots = preferences[event.payload.key] ?? {};
      slots[preferenceSlot(event.payload.chatId)] = event.payload.value;
      preferences[event.payload.key] = slots;
      continue;
    }

    if (event.type === "forum.post") {
      const chat = input.postChats?.get(event.payload.chat);
      if (header.kind !== "forum" || chat?.kind !== "forum-post" ||
          chat.ownerUserid?.toLowerCase() !== author) {
        counters.rejected += 1;
        continue;
      }
      posts.set(row.serverId, {
        post: { ...event.payload, eventId: event.id, serverId: row.serverId, author },
        deleted: false,
        gone: chat.gone,
      });
      continue;
    }

    if (event.type === "message") {
      if (event.payload.replyTo && !resolveTarget(event.payload.replyTo.eventId, row.serverId)) {
        counters.rejected += 1;
        continue;
      }
      const attachments = messageAttachments(row, event.payload.attachments);
      const item: TimelineItem = {
        serverId: row.serverId, kind: "message", author, eventId: event.id, participation,
        text: event.payload.text, edited: false, deleted: false,
        ...(attachments.length === 0 ? {} : { attachments }),
        replyTo: event.payload.replyTo?.eventId ?? null,
      };
      timeline.push(item);
      messages.set(row.serverId, { item, author, deleted: false });
      if (participation !== "outsider") advanceReadMarker(author, row.serverId);
      continue;
    }

    if (
      event.type === "edit" || event.type === "delete" || event.type === "reaction" ||
      event.type === "read" || event.type === "tag" || event.type === "question" || event.type === "vote"
    ) {
      const reference = event.payload.target;
      if (event.type === "delete") {
        const targetId = eventIdRows.get(reference);
        const post = targetId !== undefined && targetId < row.serverId ? posts.get(targetId) : undefined;
        if (post !== undefined) {
          if (post.post.author !== author && !(author === owner && header.moderation)) {
            counters.rejected += 1;
          } else {
            post.deleted = true;
          }
          continue;
        }
      }
      const target = resolveTarget(reference, row.serverId);
      if (!target) {
        counters.rejected += 1;
        continue;
      }
      const message = target.message;
      if (event.type === "edit") {
        if (message.author !== author) {
          counters.rejected += 1;
          continue;
        }
        if (message.deleted) continue;
        message.item.text = event.payload.text;
        message.item.edited = true;
      } else if (event.type === "delete") {
        if (message.author !== author && !(author === owner && header.moderation)) {
          counters.rejected += 1;
          continue;
        }
        message.deleted = true;
        message.item.deleted = true;
        message.item.text = "Nachricht gelöscht";
      } else if (event.type === "reaction") {
        if (participation === "outsider") {
          counters.rejected += 1;
          continue;
        }
        const byAuthor = reactionsState.get(reference) ?? new Map<string, Map<string, boolean>>();
        const byEmoji = byAuthor.get(author) ?? new Map<string, boolean>();
        byEmoji.set(event.payload.emoji, event.payload.active);
        byAuthor.set(author, byEmoji);
        reactionsState.set(reference, byAuthor);
        advanceReadMarker(author, row.serverId);
      } else if (event.type === "read") {
        if (participation === "outsider") {
          counters.rejected += 1;
          continue;
        }
        advanceReadMarker(author, target.serverId);
      } else if (event.type === "question") {
        // ADR-009: only the author marks their own message; a deleted message is no question.
        if (message.author !== author || message.deleted) {
          counters.rejected += 1;
          continue;
        }
        questionsState.set(reference, { active: event.payload.active, message, serverId: target.serverId });
      } else if (event.type === "vote") {
        // ADR-009: participants only, and nobody votes for their own message.
        if (participation === "outsider" || message.author === author) {
          counters.rejected += 1;
          continue;
        }
        const byAuthor = votesState.get(reference) ?? new Map<string, 1 | -1 | null>();
        byAuthor.set(author, event.payload.active ? event.payload.value ?? 1 : null);
        votesState.set(reference, byAuthor);
      } else {
        if (participation === "outsider") {
          counters.rejected += 1;
          continue;
        }
        const display = normalizeTag(event.payload.tag);
        const key = tagKey(display);
        const targetTags = tagsState.get(reference) ?? new Map<string, { display: string; active: boolean }>();
        const currentActiveCount = [...targetTags.values()].filter((tag) => tag.active).length;
        const previous = targetTags.get(key);
        if (event.payload.active && !previous?.active && currentActiveCount >= 20) {
          counters.rejected += 1;
          continue;
        }
        targetTags.set(key, { display, active: event.payload.active });
        tagsState.set(reference, targetTags);
      }
      continue;
    }

    if (event.type === "reminder") {
      // ADR-013: every participant may create, change, finish or delete; the last event wins.
      if (participation === "outsider") {
        counters.rejected += 1;
        continue;
      }
      const { rid, title, due, note, state } = event.payload;
      remindersState.set(rid, {
        rid, title, due, note: note ?? null, done: state === "done", deleted: state === "deleted",
        createdBy: remindersState.get(rid)?.createdBy ?? author,
        changedBy: author,
      });
      continue;
    }

    if (event.type === "chat.rename") {
      if (author !== owner) {
        counters.rejected += 1;
        continue;
      }
      latestOwnerName = event.payload.name;
      timeline.push({
        serverId: row.serverId, kind: "system", author, eventId: event.id, participation,
        systemEvent: "chat.rename", renamedTo: event.payload.name,
      });
      continue;
    }

    // joined / left
    if (!acceptedMembershipRows.has(row.serverId)) continue;
    timeline.push({
      serverId: row.serverId, kind: "system", author, eventId: event.id, participation,
      systemEvent: event.type,
    });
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

  // ADR-009: a question deleted after it was marked is no question any more.
  const questions = [...questionsState.entries()]
    .filter(([, state]) => state.active && !state.message.deleted)
    .sort(([, left], [, right]) => left.serverId - right.serverId)
    .map(([target]) => target);
  const votes: Record<string, string[]> = {};
  const forumVotes: NonNullable<ProjectChatResult["forumVotes"]> = {};
  for (const [target, byAuthor] of votesState) {
    const authors = [...byAuthor.entries()].filter(([, value]) => value !== null).map(([author]) => author).sort();
    if (authors.length > 0) votes[target] = authors;
    if (header.kind === "forum-post") {
      const values = [...byAuthor.values()];
      const up = values.filter((value) => value === 1).length;
      const down = values.filter((value) => value === -1).length;
      forumVotes[target] = {
        up, down, score: up - down,
        ownVote: byAuthor.get(input.selfUserid?.toLowerCase() ?? "") ?? null,
      };
    }
  }

  const reminders: ReminderState[] = [...remindersState.values()]
    .filter((reminder) => !reminder.deleted)
    .map(({ deleted: _deleted, ...reminder }) => reminder)
    .sort((left, right) => left.due - right.due || (left.rid < right.rid ? -1 : 1));

  // Collapse runs of outsider messages into one group.
  for (let index = 0; index < timeline.length;) {
    const item = timeline[index];
    if (item.participation !== "outsider" || item.kind !== "message") {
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

  return {
    header,
    displayName: latestOwnerName ?? header.name,
    timeline,
    forumPosts: [...posts.values()].filter((entry) => !entry.deleted && !entry.gone).map((entry) => entry.post),
    reactions,
    readMarkers,
    tags,
    questions,
    votes,
    forumVotes,
    reminders,
    preferences,
    admins: [...admins].sort(),
    settings: Object.fromEntries(settingsState),
    userMetadata: Object.fromEntries(userMetadataState),
    counters,
  };
}
