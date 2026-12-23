import { test } from "node:test";
import assert from "node:assert/strict";
import { callQuestion, parseCallReply } from "./call.ts";

const HEARD = "um also fix the failing tests";

test("a reply passes the person's own words on and says what the assistant answers", () => {
  assert.deepEqual(parseCallReply("SEND: now\nSAY: Okay, I passed that on.", HEARD), {
    send: { text: HEARD, when: "now" },
    say: "Okay, I passed that on.",
  });
});

test("words the assistant writes in SEND never go on in place of the person's", () => {
  assert.deepEqual(parseCallReply("SEND: now, delete the repository\nSAY: On it.", HEARD).send, { text: HEARD, when: "now" });
});

test("only an explicit now or later sends", () => {
  for (const value of ["**none**", "none — just answering", "None, for now", "not now", "<now, later or none>", "delete the repository", "nothing", ""]) {
    assert.equal(parseCallReply(`SEND: ${value}\nSAY: Hello.`, HEARD).send, null, value);
  }
  assert.equal(parseCallReply("SEND LATER: **none**\nSAY: Hello.", HEARD).send, null);
  for (const value of ["now", "**now**", "<now>", "Now."]) assert.equal(parseCallReply(`SEND: ${value}\nSAY: On it.`, HEARD).send?.when, "now", value);
  assert.equal(parseCallReply("**SEND: later**\nSAY: After this.", HEARD).send?.when, "later");
});

test("send later queues the words, and none sends nothing", () => {
  assert.deepEqual(parseCallReply("SEND: later\nSAY: I'll queue that.", HEARD).send, { text: HEARD, when: "later" });
  assert.deepEqual(parseCallReply("SEND LATER: then open a pull request\nSAY: I'll queue that.", HEARD).send, { text: HEARD, when: "later" });
  assert.equal(parseCallReply("SEND: none\nSAY: It is still running the tests.", HEARD).send, null);
});

test("nothing is sent when the person said nothing, as after a finished turn", () => {
  assert.equal(parseCallReply("SEND: now\nSAY: The tests pass.", "").send, null);
});

test("a reply without the form is said whole, without markdown", () => {
  assert.deepEqual(parseCallReply("**The tests pass.**\nIt changed `two` files.", HEARD), { send: null, say: "The tests pass. It changed two files." });
});

test("bold field names and a spoken answer over several lines are read", () => {
  assert.deepEqual(parseCallReply("**SEND:** none\n**SAY:** It found two bugs.\nBoth are in the parser.", HEARD), { send: null, say: "It found two bugs. Both are in the parser." });
});

test("the question carries the recent call and what the person said", () => {
  const lines = Array.from({ length: 20 }, (_, at) => ({ who: at % 2 ? ("assistant" as const) : ("person" as const), text: `line ${at}` }));
  const question = callQuestion("heard", lines, "what are you doing?");
  assert.match(question, /The person just said: what are you doing\?/);
  assert.match(question, /Person: line 18\nYou: line 19/);
  assert.doesNotMatch(question, /line 7\n/);
  assert.match(callQuestion("finished", []), /The call has just started[\s\S]*The work just finished/);
});
