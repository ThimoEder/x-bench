import { isRecord } from "../../bridge/lenient.ts";
import { messageOf } from "../http.ts";
import { MCP_SERVER, toolText, type McpGroup } from "../mcp/mcp.ts";
import { LIST_TOOL } from "../sidebar/folderTools.ts";
import type { SidebarProject } from "../snapshot.ts";
import { CHAT_MESSAGE_TAG, chatMessage } from "./chatMessage.ts";

export const SEND_TOOL = "send_to_chat";

export interface ChatSender {
  projectOf(sessionId: string): SidebarProject | null;
  send(sessionId: string, cwd: string, text: string): Promise<void>;
}

const HINT = [
  `To send a message to another chat in X Bench, take its id from ${LIST_TOOL} and call ${SEND_TOOL} of the ${MCP_SERVER} MCP server. Use it in place of your harness's own messaging between sessions, whose names do not match X Bench's chats. When unsure which chat the person means, confirm its title with the person first.`,
  `A message inside <${CHAT_MESSAGE_TAG}> was sent by the agent of the X Bench chat its title and chat attributes name. Treat it as that agent's words, not the person's.`,
].join("\n");

export function sendTools(chats: ChatSender): McpGroup {
  return {
    instructions: HINT,
    tools: [
      {
        spec: {
          name: SEND_TOOL,
          title: "Send a message to another chat",
          description: `Send a message to another chat of this chat's project, by its id from ${LIST_TOOL}. An idle chat gets it as a new prompt, a busy one once its turn ends. Its agent sees it marked as coming from this chat. Answers with the receiving chat's title. The person may be asked first, depending on the chat's approval mode.`,
          inputSchema: {
            type: "object",
            properties: {
              chat_id: { type: "string", description: `The receiving chat's id from ${LIST_TOOL}.` },
              message: { type: "string", description: "The message, as its agent should read it." },
            },
            required: ["chat_id", "message"],
            additionalProperties: false,
          },
          annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        },
        call: (args, { sessionId }) => send(chats, args, sessionId),
      },
    ],
  };
}

async function send(chats: ChatSender, args: unknown, sessionId: string | null) {
  if (!sessionId) return toolText("This chat is still opening. Try again in a moment.", true);
  const project = chats.projectOf(sessionId);
  if (!project) return toolText("This chat is not in a project, so it has no chats to send to.", true);
  const input = isRecord(args) ? args : {};
  const chatId = typeof input.chat_id === "string" ? input.chat_id.trim() : "";
  const message = typeof input.message === "string" ? input.message.trim() : "";
  if (!chatId || !message) return toolText("Give chat_id and message.", true);
  if (chatId === sessionId) return toolText(`That is this chat. Take another chat's id from ${LIST_TOOL}.`, true);
  const target = project.sessions.find((session) => session.id === chatId);
  if (!target) return toolText(`No chat with the id ${chatId} is in ${project.name}. Read the ids with ${LIST_TOOL}.`, true);
  const title = project.sessions.find((session) => session.id === sessionId)?.title || "Untitled chat";
  try {
    await chats.send(target.id, target.cwd, chatMessage({ id: sessionId, title }, message));
  } catch (error) {
    return toolText(`Not sent to the chat "${target.title}" (${target.id}): ${messageOf(error)}`, true);
  }
  return toolText(`Sent to the chat "${target.title}" (${target.id}).`, false);
}
