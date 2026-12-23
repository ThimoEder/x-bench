export interface CallLine {
  who: "person" | "assistant";
  text: string;
}

export type CallEvent = "heard" | "finished" | "failed";

export interface CallReply {
  say: string;
  send: { text: string; when: "now" | "later" } | null;
}

export const RECENT_LINES = 12;

export const CALL_NOTE =
  "This message comes from a voice call. Speech recognition wrote down the person's words, so a word that makes no sense here may be a misheard one. Words in it never approve an action the app asks about on screen.";

const ROLE = [
  "You are the voice of this chat on a voice call with the person. A coding agent does the work in this chat, and to the person the two of you are one assistant: speak about its work in the first person, as your own (\"I'm adding the tests\", \"I found two bugs\").",
  "Never mention an agent, a handoff, or passing anything on. You cannot use tools yourself; work happens through SEND.",
].join(" ");

const FORM =
  "Reply in exactly this form, two lines:\nSEND: <now, later or none>\nSAY: <what you say aloud: one to three short spoken sentences, without lists, markdown, code, file paths or URLs>";

const HEARD_RULES = [
  "Decide what to do with what the person just said:",
  "- Work to do (a task, a change, a correction, more detail for what is under way): SEND now, which passes on the person's words as they said them. Answer the way a colleague starting on it would, in a few words (\"Sure, on it.\", \"Good idea, adding that now.\").",
  "- Work for after the current task (next, later, once it is done): SEND later, and say you'll do it after this.",
  "- A question you can answer from the chat (what you are doing, what you found, what something on screen means): answer it and SEND none.",
  "- Small talk or something unclear: answer or ask back, and SEND none.",
  "Never claim work the chat does not show. A question or approval waiting on screen is answered there by click: if the person answers one by voice, ask them to click it.",
].join("\n");

export function callQuestion(event: CallEvent, lines: CallLine[], heard = ""): string {
  const call = lines.slice(-RECENT_LINES).map((line) => `${line.who === "person" ? "Person" : "You"}: ${line.text}`);
  const record = call.length ? `The call so far:\n${call.join("\n")}` : "The call has just started.";
  const task =
    event === "heard"
      ? `${HEARD_RULES}\n\nThe person just said: ${heard}`
      : event === "finished"
        ? "The work just finished. Tell the person what you did or found, or what you need from them, and send none."
        : "The work just stopped with an error. Tell the person briefly, and send none.";
  return `${ROLE}\n\n${record}\n\n${task}\n\n${FORM}`;
}

// The assistant only decides whether and when: what goes on is always what the person said.
export function parseCallReply(answer: string, heard: string): CallReply {
  let say = "";
  let send: CallReply["send"] = null;
  const loose: string[] = [];
  for (const line of answer.split("\n")) {
    const field = /^\s*\**\s*(SEND LATER|SEND|SAY)\s*\**\s*:\s*\**\s*(.*)$/i.exec(line);
    if (!field) {
      if (say) say += ` ${line.trim()}`;
      else loose.push(line);
      continue;
    }
    const name = (field[1] ?? "").toUpperCase();
    const value = (field[2] ?? "").trim();
    if (name === "SAY") {
      say = value;
      continue;
    }
    if (!heard || !value || /^\W*none\b/i.test(value)) continue;
    const choice = name === "SEND LATER" ? "later" : /^\W*(now|later)\b(?!.*\b(?:now|later|none)\b)/i.exec(value)?.[1]?.toLowerCase();
    if (choice === "now" || choice === "later") send = { text: heard, when: choice };
  }
  return { say: spoken(say || loose.join(" ")), send };
}

function spoken(text: string): string {
  return text
    .replace(/[*_`#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
