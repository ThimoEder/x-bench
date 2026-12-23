import type { Host } from "../app.ts";
import { notePrompt } from "../sidebar/sidebar.ts";
import { withHandoff } from "./handoff.ts";
import { isDirectory } from "./sessions.ts";

type Needs = Pick<Host, "providers" | "store" | "chatRecords" | "publish" | "presentedOpen" | "activity" | "catalogSnapshot" | "changeSidebar" | "ensureProvider" | "providerError" | "sessionError" | "sessionRules">;

export function promptSender({ providers, store, chatRecords, publish, presentedOpen, activity, catalogSnapshot, changeSidebar, ensureProvider, providerError, sessionError, sessionRules }: Needs) {
  function refusal(sessionId: string): string | null {
    if (store.goneFolders.has(sessionId)) return "This chat's folder is gone. Continue it in another folder first.";
    const provider = providers.forSession(sessionId);
    if (!store.switching.has(sessionId) && !providers.isEnabled(provider)) return `${provider.label} is off. Turn it on in Settings to send.`;
    return null;
  }

  // A prompt, or a follow-up while a turn runs. A switched chat's first message on the new provider carries the
  // conversation that provider missed.
  // Resolves once the message is on its way, before its turn ends.
  async function sendPrompt(sessionId: string, given: unknown, attachments: unknown, note?: string): Promise<void> {
    const provider = providers.forSession(sessionId);
    if (provider.getSession(sessionId)?.status !== "running") {
      try {
        // A chat kept open while its provider was off starts the provider again with its next message.
        await ensureProvider(provider);
      } catch (error) {
        providerError(provider, error);
        return;
      }
    }
    const record = chatRecords.get(sessionId);
    const handoff = record?.pending ?? null;
    if (record && handoff) chatRecords.save(sessionId, { ...record, pending: null });
    const text = handoff ? withHandoff(handoff, String(given ?? "")) : given;
    const before = provider.getSession(sessionId)?.transcript.length ?? 0;
    const send = provider.getSession(sessionId)?.status === "running" ? provider.followUp(sessionId, text, attachments, { note }) : provider.prompt(sessionId, text, attachments, { note });
    const reportFailure = sessionError(sessionId, provider);
    send.catch((error: unknown) => {
      // Only a message that never reached the session gives its handoff back: one the harness took carries it.
      const now = chatRecords.get(sessionId);
      if (handoff && now && !now.pending && (provider.getSession(sessionId)?.transcript.length ?? 0) <= before) chatRecords.save(sessionId, { ...now, pending: handoff });
      reportFailure(error);
    });
  }

  async function deliver(sessionId: string, text: unknown, { attachments, note, folder }: { attachments?: unknown; note?: string | undefined; folder?: string } = {}): Promise<void> {
    const run = store.switching.get(sessionId);
    if (run) {
      run.held.push({ text, attachments, note });
      changeSidebar((state) => notePrompt(state, sessionId));
      publish({ open: presentedOpen(), ...catalogSnapshot() });
      return;
    }
    const provider = providers.forSession(sessionId);
    if (folder) {
      await ensureProvider(provider);
      await store.loading.get(sessionId);
      if (!provider.getSession(sessionId)) {
        if (!isDirectory(folder)) throw new Error("This chat's folder is gone.");
        await provider.loadSession(sessionId, folder, { rules: sessionRules(folder, null, sessionId) });
      }
    }
    store.unsent.delete(sessionId);
    changeSidebar((state) => notePrompt(state, sessionId));
    publish({ ...catalogSnapshot(), ...activity() });
    void sendPrompt(sessionId, text, attachments, note);
  }

  return { refusal, sendPrompt, deliver };
}
