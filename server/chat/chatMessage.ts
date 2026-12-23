export const CHAT_MESSAGE_TAG = "x-bench-chat-message";

export function chatMessage(from: { id: string; title: string }, text: string): string {
  const attribute = (value: string) => value.replace(/[<>"]/g, "");
  const body = text.replaceAll(`</${CHAT_MESSAGE_TAG}>`, "");
  return `<${CHAT_MESSAGE_TAG} chat="${attribute(from.id)}" title="${attribute(from.title)}">\n${body}\n</${CHAT_MESSAGE_TAG}>`;
}
