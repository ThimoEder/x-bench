export interface MicrophoneTake {
  sampleRate: number;
  chunks: Float32Array[];
  close(): void;
}

// The loudness of a chunk, 0 for silence and about 0.3 for loud speech close to the Mac.
export function levelOf(chunk: Float32Array) {
  let sum = 0;
  for (const sample of chunk) sum += sample * sample;
  return chunk.length ? Math.sqrt(sum / chunk.length) : 0;
}

// With onChunk, the caller keeps the samples it needs and chunks stays empty.
export async function openMicrophone(onChunk?: (chunk: Float32Array) => void, constraints: MediaTrackConstraints | true = true): Promise<MicrophoneTake> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("Microphone unavailable");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: constraints });
  const audio = new AudioContext();
  const source = audio.createMediaStreamSource(stream);
  const chunks: Float32Array[] = [];
  let node: AudioWorkletNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  const gain = audio.createGain();
  gain.gain.value = 0;
  try {
    await audio.audioWorklet.addModule(new URL("../chat/composer/voice-worklet.js", import.meta.url));
    node = new AudioWorkletNode(audio, "voice-capture");
    node.port.onmessage = (event: MessageEvent<unknown>) => {
      if (!(event.data instanceof Float32Array) || !event.data.length) return;
      if (!onChunk) chunks.push(event.data);
      onChunk?.(event.data);
    };
    source.connect(node);
    node.connect(gain);
  } catch {
    processor = audio.createScriptProcessor(4096, 1, 1);
    processor.onaudioprocess = (event) => {
      const chunk = new Float32Array(event.inputBuffer.getChannelData(0));
      if (!onChunk) chunks.push(chunk);
      onChunk?.(chunk);
    };
    source.connect(processor);
    processor.connect(gain);
  }
  if (!node && !processor) throw new Error("Microphone unavailable");
  gain.connect(audio.destination);
  if (audio.state === "suspended") await audio.resume();
  return {
    sampleRate: audio.sampleRate,
    chunks,
    close() {
      node?.disconnect();
      processor?.disconnect();
      source.disconnect();
      gain.disconnect();
      for (const track of stream.getTracks()) track.stop();
      audio.close().catch(() => {});
    },
  };
}
