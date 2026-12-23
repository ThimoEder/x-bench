import { z } from "zod";
import { MAX_WAV_BYTES, readAudio } from "./voice.ts";
import { isSpeechEngine, MAX_SPEAK_CHARS } from "./speech.ts";
import { messageOf, sendJson } from "../http.ts";
import type { Host } from "../app.ts";
import { route, type Route } from "../router.ts";
import { deskGuard } from "../routeGuard.ts";
import { SessionBody } from "../bodies.ts";
import { callQuestion, parseCallReply } from "./call.ts";
import { createCallPlayers } from "./callPlayers.ts";

const SpeechBody = z.object({ engine: z.unknown().optional(), text: z.unknown().optional(), voice: z.unknown().optional() });

export function voiceRoutes(host: Host): Route[] {
  const { voice, quietVolume, speech } = host;
  const { withSession } = deskGuard(host);
  const players = createCallPlayers();
  return [
    route({
      method: "POST",
      path: "/api/voice/call",
      body: SessionBody.extend({
        event: z.enum(["start", "heard", "finished", "failed"]),
        heard: z.string().max(4000).default(""),
        lines: z.array(z.object({ who: z.enum(["person", "assistant"]), text: z.string().max(4000) })).max(200).default([]),
      }),
      handle: withSession(async ({ res, body, sessionId, provider }) => {
        const fast = speech.view().settings.assistant === "fast";
        if (body.event === "start") {
          if (fast) provider.warmSideQuestion?.(sessionId);
          sendJson(res, 200, { say: "", send: null });
          return;
        }
        if (!provider.sideQuestion) {
          sendJson(res, 400, { error: `${provider.label} cannot take a voice call yet` });
          return;
        }
        try {
          const { answer } = await provider.sideQuestion(sessionId, callQuestion(body.event, body.lines, body.heard.trim()), { keep: false, fast });
          sendJson(res, 200, parseCallReply(answer, body.event === "heard" ? body.heard.trim() : ""));
        } catch (error) {
          sendJson(res, 502, { error: messageOf(error) || "The voice assistant did not answer" });
        }
      }),
    }),
    route({
      method: "POST",
      path: "/api/voice/players",
      body: z.object({ call: z.string().min(1).max(80), pause: z.boolean() }),
      async handle({ res, body }) {
        await (body.pause ? players.pause(body.call) : players.resume(body.call));
        sendJson(res, 200, { ok: true });
      },
    }),
    ...speechRoutes(host),
    {
      method: "GET",
      path: "/api/voice",
      handle({ res }) {
        sendJson(res, 200, voice.status());
      },
    },
    {
      method: "POST",
      path: "/api/voice/download",
      handle({ res }) {
        // The page polls GET /api/voice for progress and the outcome.
        voice.prepare().catch(() => {});
        sendJson(res, 200, voice.status());
      },
    },
    {
      method: "POST",
      path: "/api/voice/cancel",
      handle({ res }) {
        voice.cancel();
        sendJson(res, 200, voice.status());
      },
    },
    {
      method: "DELETE",
      path: "/api/voice",
      async handle({ res }) {
        if (!(await voice.remove())) {
          sendJson(res, 409, { error: "The speech model is in use. Try again when it is done." });
          return;
        }
        sendJson(res, 200, voice.status());
      },
    },
    {
      method: "POST",
      path: "/api/transcribe",
      raw: true,
      contentType: "audio/wav",
      maxBody: MAX_WAV_BYTES,
      async handle({ req, res }) {
        const audio = await readAudio(req);
        if (!audio) {
          sendJson(res, 413, { error: "Recording is too long" });
          return;
        }
        try {
          sendJson(res, 200, { text: await voice.transcribe(audio) });
        } catch (error) {
          sendJson(res, 500, { error: messageOf(error) || "Transcription failed" });
        }
      },
    },
    route({
      method: "POST",
      path: "/api/quiet-volume",
      body: z.object({ quiet: z.boolean().optional(), take: z.string().optional(), level: z.number().optional() }),
      async handle({ res, body }) {
        const take = body.take || "page";
        await (body.quiet === true ? quietVolume.lower(take, body.level) : quietVolume.restore(take));
        sendJson(res, 200, { ok: true });
      },
    }),
  ];
}

function pcm16(samples: Float32Array) {
  const out = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i] ?? 0)) * 32767), i * 2);
  return out;
}

function speechRoutes({ speech }: Host): Route[] {
  return [
    {
      method: "GET",
      path: "/api/speech",
      async handle({ res }) {
        sendJson(res, 200, speech.view());
      },
    },
    route({
      method: "POST",
      path: "/api/speech/settings",
      body: z.record(z.string(), z.unknown()),
      async handle({ res, body }) {
        sendJson(res, 200, speech.update(body));
      },
    }),
    route({
      method: "POST",
      path: "/api/speech/install",
      body: SpeechBody,
      async handle({ res, body }) {
        if (!isSpeechEngine(body.engine)) {
          sendJson(res, 400, { error: "Unknown voice engine" });
          return;
        }
        speech.install(body.engine);
        sendJson(res, 202, speech.view());
      },
    }),
    route({
      method: "POST",
      path: "/api/speech/cancel",
      body: SpeechBody,
      async handle({ res, body }) {
        if (isSpeechEngine(body.engine)) speech.cancel(body.engine);
        sendJson(res, 200, speech.view());
      },
    }),
    route({
      method: "POST",
      path: "/api/speech/remove",
      body: SpeechBody,
      async handle({ res, body }) {
        if (!isSpeechEngine(body.engine)) {
          sendJson(res, 400, { error: "Unknown voice engine" });
          return;
        }
        try {
          await speech.remove(body.engine);
          sendJson(res, 200, speech.view());
        } catch (error) {
          sendJson(res, 500, { error: messageOf(error) || "Removing the voice failed" });
        }
      },
    }),
    route({
      method: "POST",
      path: "/api/speak/stream",
      body: SpeechBody,
      async handle({ res, body }) {
        const text = typeof body.text === "string" ? body.text.trim() : "";
        if (!text || text.length > MAX_SPEAK_CHARS) {
          sendJson(res, 400, { error: `Send between 1 and ${MAX_SPEAK_CHARS} characters of text` });
          return;
        }
        const abort = new AbortController();
        res.on("close", () => {
          if (!res.writableEnded) abort.abort();
        });
        try {
          await speech.stream(
            text,
            { engine: isSpeechEngine(body.engine) ? body.engine : undefined, voice: typeof body.voice === "string" ? body.voice : undefined, signal: abort.signal },
            (clip) => {
              if (!res.headersSent) res.writeHead(200, { "content-type": "application/octet-stream", "x-sample-rate": String(clip.sampleRate), "cache-control": "no-store" });
              res.write(pcm16(clip.samples));
            },
          );
          if (!res.headersSent) res.writeHead(204);
          res.end();
        } catch (error) {
          if (res.headersSent) res.destroy();
          else sendJson(res, 500, { error: messageOf(error) || "Speech failed" });
        }
      },
    }),
    route({
      method: "POST",
      path: "/api/speak",
      body: SpeechBody,
      async handle({ res, body }) {
        const text = typeof body.text === "string" ? body.text.trim() : "";
        if (!text || text.length > MAX_SPEAK_CHARS) {
          sendJson(res, 400, { error: `Send between 1 and ${MAX_SPEAK_CHARS} characters of text` });
          return;
        }
        try {
          const wav = await speech.speak(text, {
            engine: isSpeechEngine(body.engine) ? body.engine : undefined,
            voice: typeof body.voice === "string" ? body.voice : undefined,
          });
          res.writeHead(200, { "content-type": "audio/wav", "content-length": wav.length, "cache-control": "no-store" });
          res.end(wav);
        } catch (error) {
          sendJson(res, 500, { error: messageOf(error) || "Speech failed" });
        }
      },
    }),
  ];
}
