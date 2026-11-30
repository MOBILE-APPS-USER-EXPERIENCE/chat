import type { TimelineItem } from "../envelope";
import type { OutboxStatus } from "../storage/types";
import { isForwardedText } from "./forward-text";
import { strictTarget } from "./strict-timeline";

/*
 * Which timeline items of a strict chat may be edited or deleted (ADR-007 section 4). Edit and
 * delete are envelope events, so only items that came from an event with an event id qualify:
 * legacy rows (`m<n>`) and plain rows of another client never do. Nothing here is enforced by the
 * server; the projection checks the same authority again.
 */

/** The outbox state of a pending item, as far as the predicates care. */
export type PendingState = { status: OutboxStatus };

/** The chat facts a delete needs: the owner may delete in a moderated chat. */
export type DeleteAuthority = {
  selfUserid: string;
  ownerUserid: string | null;
  moderation: boolean;
};

function sameUser(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** An item is changeable when it is a live event message that is not being sent right now. */
function isChangeable(
  item: Pick<TimelineItem, "kind" | "source" | "eventId" | "deleted">,
  pending: PendingState | undefined,
): boolean {
  return (
    item.kind === "message" &&
    item.source === "event" &&
    item.eventId !== null &&
    item.deleted !== true &&
    pending?.status !== "sending"
  );
}

/** Only the author may edit, and only a live event message that is not being sent. */
export function canEditStrictItem(
  item: Pick<TimelineItem, "kind" | "source" | "eventId" | "deleted" | "author"> & { text?: string },
  selfUserid: string,
  pending?: PendingState,
): boolean {
  // ADR-010: a forwarded message keeps the original text; it can be deleted, not edited.
  return isChangeable(item, pending) && sameUser(item.author, selfUserid) && !isForwardedText(item.text);
}

/**
 * The author may delete, and so may the owner of a moderated chat. Same item rules as edit.
 */
export function canDeleteStrictItem(
  item: Pick<TimelineItem, "kind" | "source" | "eventId" | "deleted" | "author">,
  authority: DeleteAuthority,
  pending?: PendingState,
): boolean {
  if (!isChangeable(item, pending)) return false;
  if (sameUser(item.author, authority.selfUserid)) return true;
  return (
    authority.ownerUserid !== null &&
    sameUser(authority.selfUserid, authority.ownerUserid) &&
    authority.moderation
  );
}

/** Saving is only allowed when the new text is not empty and differs from the old one. */
export function isEditChange(oldText: string, newText: string): boolean {
  const next = newText.trim();
  return next.length > 0 && next !== oldText.trim();
}

/** What an edit changes: a sent event message, or a row that is still in the outbox. */
export type EditTarget =
  | { kind: "event"; target: string; text: string }
  | { kind: "pending"; clientMessageId: string; text: string };

/**
 * What a delete removes: a sent event message, or a row that is still in the outbox. `moderation`
 * only drives the confirmation text; the projector checks the authority again.
 */
export type DeleteTarget =
  | { kind: "event"; target: string; moderation: boolean }
  | { kind: "pending"; clientMessageId: string };

/**
 * The edit target of one timeline item. A pending item is still an outbox row, so it is edited in
 * place by its `clientMessageId`; a sent item is edited by its event reference. `text` is the
 * projected text, never the stored envelope.
 */
export function editTargetOf(
  item: TimelineItem,
  pending: { clientMessageId: string } | undefined,
): EditTarget {
  if (pending !== undefined) {
    return { kind: "pending", clientMessageId: pending.clientMessageId, text: item.text ?? "" };
  }
  return { kind: "event", target: strictTarget(item), text: item.text ?? "" };
}

/** The delete target of one timeline item; a pending item is discarded, not deleted. */
export function deleteTargetOf(
  item: TimelineItem,
  pending: { clientMessageId: string } | undefined,
  selfUserid: string,
): DeleteTarget {
  if (pending !== undefined) {
    return { kind: "pending", clientMessageId: pending.clientMessageId };
  }
  return {
    kind: "event",
    target: strictTarget(item),
    moderation: !sameUser(item.author, selfUserid),
  };
}
