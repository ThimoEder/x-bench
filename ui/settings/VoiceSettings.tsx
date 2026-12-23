import { useEffect, useRef, useState } from "react";
import type { SpeechEngineId, SpeechEngineView, SpeechVoiceInfo } from "../../server/voice/speech.ts";
import { cancelSpeech, installSpeech, playPreview, removeSpeech, stopPreview, updateSpeech, useSpeech } from "../voice/useSpeech.ts";

const ABOUT: Record<SpeechEngineId, { tag: string; copy: string; facts: string[] }> = {
  kokoro: {
    tag: "Fast",
    copy: "Light and quick. Starts reading within a second or two and runs on the processor, so it stays out of the way of builds and simulators.",
    facts: ["Starts in about 1 s", "English · US and UK"],
  },
};

const ASSISTANTS = [
  { id: "fast", label: "Fast model", hint: "Claude Haiku, GPT-6 Luna · Grok uses the chat's model" },
  { id: "chat", label: "The chat's model", hint: "Answers as fast as the chat's own model" },
] as const;

const BADGES = ["#f4c7a1", "#c9b8f2", "#a8d8c8", "#f2b8c6", "#b8d4f2", "#e6e1a8", "#c8e0a8", "#d8c0a8", "#a8c8e0", "#e0b8a8"];

export function VoiceSettings() {
  const view = useSpeech();
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const sampleRun = useRef(0);

  useEffect(() => () => stopPreview(), []);

  if (!view) return <p className="setup-status">Loading…</p>;
  const { settings } = view;
  const engine = view.engines.find((item) => item.id === settings.engine) ?? view.engines[0];
  if (!engine) return null;
  const voice = engine.voices.find((item) => item.id === settings.voices[engine.id]) ?? engine.voices[0];
  const on = settings.enabled && engine.installed;

  function act(job: Promise<unknown>) {
    setError("");
    job.catch((failure: unknown) => setError(failure instanceof Error ? failure.message : "Request failed"));
  }

  function preview(item: SpeechVoiceInfo) {
    if (!engine) return;
    const key = `${engine.id}:${item.id}`;
    const run = ++sampleRun.current;
    if (playing === key) {
      stopPreview();
      setPlaying(null);
      setLoading(null);
      return;
    }
    setPlaying(key);
    setLoading(key);
    setError("");
    playPreview(engine.id, item.id, `Hi, I'm ${item.label}. This is how I'd read your replies to you.`, () => {
      if (run === sampleRun.current) setLoading(null);
    })
      .catch((failure: unknown) => {
        if (run === sampleRun.current) setError(failure instanceof Error ? failure.message : "The sample failed");
      })
      .finally(() => {
        if (run !== sampleRun.current) return;
        setPlaying(null);
        setLoading(null);
      });
  }

  return (
    <div className="voice-settings" data-testid="voice-settings">
      <p className="sheet-copy">Talk with your agents on a voice call. Listening and the voice run on this Mac; the assistant that answers and passes your words on runs on the model chosen below.</p>

      <div className={on ? "voice-hero is-on" : "voice-hero"}>
        <span className="voice-hero-orb" aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
        </span>
        <div className="voice-hero-text">
          <strong>Voice calls</strong>
          <span>
            {!engine.installed
              ? `Download ${engine.label} below to turn it on.`
              : on
                ? `On · ${engine.label}, voice ${voice?.label ?? ""}. Start a call with the waveform button beside the microphone.`
                : "Off. Turn it on to get the waveform button beside the microphone."}
          </span>
        </div>
        <input
          type="checkbox"
          role="switch"
          className="voice-switch"
          aria-label="Voice calls"
          checked={on}
          disabled={!engine.installed}
          data-testid="voice-mode-enabled"
          onChange={(event) => act(updateSpeech({ enabled: event.target.checked }))}
        />
      </div>

      <p className="voice-section-label">Assistant</p>
      <div className="voice-tile" data-testid="voice-assistant">
        <div className="voice-segment" role="radiogroup" aria-label="Assistant">
          {ASSISTANTS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={item.id === settings.assistant}
              className={item.id === settings.assistant ? "is-on" : undefined}
              onClick={() => act(updateSpeech({ assistant: item.id }))}
            >
              <strong>{item.label}</strong>
              <small>{item.hint}</small>
            </button>
          ))}
        </div>
      </div>

      <p className="voice-section-label">Engine</p>
      <div className="voice-tile" data-testid="voice-engine">
        <div className="voice-segment" role="radiogroup" aria-label="Engine">
          {view.engines.map((item) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={item.id === engine.id}
              className={item.id === engine.id ? "is-on" : undefined}
              data-testid={`voice-engine-${item.id}`}
              onClick={() => {
                stopPreview();
                act(updateSpeech({ engine: item.id }));
              }}
            >
              <strong>
                {item.label}
                {item.installed ? <span className="voice-segment-dot" title="Downloaded" /> : null}
              </strong>
              <small>
                {ABOUT[item.id].tag} · {sizeOf(item.bytes)}
              </small>
            </button>
          ))}
        </div>
        <div className="voice-tile-body">
          <p className="voice-tile-copy">{ABOUT[engine.id].copy}</p>
          <div className="voice-facts">
            {[sizeOf(engine.bytes), ...ABOUT[engine.id].facts].map((fact) => (
              <span key={fact}>{fact}</span>
            ))}
          </div>
          <EngineBody engine={engine} voice={voice} playing={playing} loading={loading} onPreview={preview} act={act} />
        </div>
      </div>
      {error ? <p className="sheet-error">{error}</p> : null}
    </div>
  );
}

interface EngineBodyProps {
  engine: SpeechEngineView;
  voice: SpeechVoiceInfo | undefined;
  playing: string | null;
  loading: string | null;
  onPreview: (voice: SpeechVoiceInfo) => void;
  act: (job: Promise<unknown>) => void;
}

function EngineBody({ engine, voice, playing, loading, onPreview, act }: EngineBodyProps) {
  if (!engine.supported) return <p className="voice-note">{engine.label} needs a Mac with Apple silicon.</p>;

  if (engine.installing) {
    const { label, done, total } = engine.installing;
    const progress = total ? Math.min(1, (done ?? 0) / total) : null;
    return (
      <div className="voice-progress" role="status">
        <span className="voice-progress-bar">
          <span className={progress === null ? "is-busy" : undefined} style={progress === null ? undefined : { width: `${progress * 100}%` }} />
        </span>
        <small>{progress === null || !total ? `${label}…` : `${label} · ${sizeOf(done ?? 0)} of ${sizeOf(total)}`}</small>
        <button type="button" className="voice-ghost" onClick={() => act(cancelSpeech(engine.id))}>
          Cancel
        </button>
      </div>
    );
  }

  if (!engine.installed || !voice) {
    return (
      <>
        {engine.error ? <p className="sheet-error voice-error">{engine.error}</p> : null}
        <button type="button" className="voice-download" data-testid={`voice-download-${engine.id}`} onClick={() => act(installSpeech(engine.id))}>
          {engine.error ? "Try again" : `Download ${engine.label} · ${sizeOf(engine.bytes)}`}
        </button>
      </>
    );
  }

  const chosenPlaying = playing === `${engine.id}:${voice.id}`;
  return (
    <>
      <p className="voice-field-label">Voice</p>
      <div className="voice-row">
        <VoicePicker engine={engine} voice={voice} playing={playing} onPreview={onPreview} onChoose={(id) => act(updateSpeech({ voice: id }))} />
        <button type="button" className={chosenPlaying ? "voice-preview is-playing" : "voice-preview"} onClick={() => onPreview(voice)}>
          {chosenPlaying ? <StopIcon /> : <PlayIcon />}
          {!chosenPlaying ? "Preview" : loading === playing ? "Loading…" : "Stop"}
        </button>
      </div>
      <div className="voice-foot">
        <span>✓ Downloaded and ready</span>
        <button type="button" className="voice-ghost" onClick={() => act(removeSpeech(engine.id))}>
          Remove · frees {sizeOf(engine.bytes)}
        </button>
      </div>
    </>
  );
}

interface VoicePickerProps {
  engine: SpeechEngineView;
  voice: SpeechVoiceInfo;
  playing: string | null;
  onPreview: (voice: SpeechVoiceInfo) => void;
  onChoose: (id: string) => void;
}

function VoicePicker({ engine, voice, playing, onPreview, onChoose }: VoicePickerProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(event: MouseEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
    }
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const groups = new Map<string, SpeechVoiceInfo[]>();
  for (const item of engine.voices) {
    const group = item.detail.split(" · ")[0] ?? "";
    groups.set(group, [...(groups.get(group) ?? []), item]);
  }

  return (
    <div className="voice-picker" ref={root}>
      <button type="button" className="voice-picker-button" aria-haspopup="listbox" aria-expanded={open} data-testid="voice-picker" onClick={() => setOpen(!open)}>
        <Badge engine={engine} voice={voice} />
        <span className="voice-picker-name">
          <strong>{voice.label}</strong>
          <small>{voice.detail}</small>
        </span>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="m3 4.5 3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open ? (
        <div className="voice-picker-menu" role="listbox" aria-label="Voice">
          {[...groups].map(([group, items]) => (
            <div key={group}>
              <p className="voice-picker-group">{group}</p>
              {items.map((item) => {
                const key = `${engine.id}:${item.id}`;
                return (
                  <div key={item.id} className="voice-option" role="option" aria-selected={item.id === voice.id}>
                    <button
                      type="button"
                      className="voice-option-pick"
                      onClick={() => {
                        onChoose(item.id);
                        setOpen(false);
                      }}
                    >
                      <span className="voice-option-check">{item.id === voice.id ? "✓" : ""}</span>
                      <Badge engine={engine} voice={item} />
                      <span>
                        {item.label}
                        <small>{item.detail.split(" · ")[1] ?? ""}</small>
                      </span>
                    </button>
                    <button
                      type="button"
                      className={playing === key ? "voice-option-play is-playing" : "voice-option-play"}
                      aria-label={playing === key ? `Stop ${item.label}` : `Play a sample of ${item.label}`}
                      onClick={() => onPreview(item)}
                    >
                      {playing === key ? <StopIcon /> : <PlayIcon />}
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Badge({ engine, voice }: { engine: SpeechEngineView; voice: SpeechVoiceInfo }) {
  const index = engine.voices.findIndex((item) => item.id === voice.id);
  return (
    <span className="voice-badge" style={{ background: BADGES[index % BADGES.length] }} aria-hidden="true">
      {voice.label.slice(0, 1)}
    </span>
  );
}

function sizeOf(bytes: number) {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
}

function PlayIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M5 3.4v9.2a.6.6 0 0 0 .9.5l7.3-4.6a.6.6 0 0 0 0-1L5.9 2.9a.6.6 0 0 0-.9.5Z" fill="currentColor" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="4" y="4" width="8" height="8" rx="1.4" fill="currentColor" />
    </svg>
  );
}
