import type { ComponentType } from "react";

export type MessageOptionsButtonProps = {
  messageId: number;
  onEditTags: () => void;
  onReply: () => void;
  reactions: readonly string[];
  onReact: (emoji: string) => void;
  /** True in a strict chat: reactions and tags are shared events, not device-only. */
  shared: boolean;
};

const MessageOptionsButton: ComponentType<MessageOptionsButtonProps> = () => null;

export default MessageOptionsButton;
