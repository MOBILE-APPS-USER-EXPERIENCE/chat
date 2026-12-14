import type { ComponentType } from "react";
import type { MessageAttachment } from "@/envelope";

export type MessageOptionsButtonProps = {
  messageId: number;
  attachments?: readonly MessageAttachment[];
  readOnly?: boolean;
  onEditTags: () => void;
  onReply: () => void;
  reactions: readonly string[];
  onReact: (emoji: string) => void;
  /** True in a strict chat: reactions and tags are shared events, not device-only. */
  shared: boolean;
  /** Only set for messages the current user may edit (own text messages). */
  onEdit?: () => void;
  /** Only set for messages the current user may delete (own messages). */
  onDelete?: () => void;
  /** ADR-010: set for text messages that can be forwarded. */
  onForward?: () => void;
  /** Only set for own messages in study rooms (ADR-009). */
  onToggleQuestion?: () => void;
  isQuestion?: boolean;
};

const MessageOptionsButton: ComponentType<MessageOptionsButtonProps> = () => null;

export default MessageOptionsButton;
