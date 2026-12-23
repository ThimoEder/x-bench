// The parts of sherpa-onnx-node that server/voice/voice.ts and server/voice/speech.ts use. The package ships
// JavaScript only. Shapes follow its JSDoc in types.js and non-streaming-asr.js.
declare module "sherpa-onnx-node" {
  export interface FeatureConfig {
    sampleRate?: number;
    featureDim?: number;
  }

  export interface OfflineTransducerModelConfig {
    encoder?: string;
    decoder?: string;
    joiner?: string;
  }

  export interface OfflineModelConfig {
    transducer?: OfflineTransducerModelConfig;
    tokens?: string;
    numThreads?: number;
    provider?: string;
    debug?: number;
    modelType?: string;
  }

  export interface OfflineRecognizerConfig {
    featConfig?: FeatureConfig;
    modelConfig?: OfflineModelConfig;
  }

  export interface Waveform {
    samples: Float32Array;
    sampleRate: number;
  }

  export interface OfflineRecognizerResult {
    lang: string;
    emotion: string;
    event: string;
    text: string;
    timestamps: number[];
    durations: number[];
    tokens: string[];
    ys_log_probs: number[];
    words: number[];
  }

  export class OfflineStream {
    acceptWaveform(waveform: Waveform): void;
  }

  export class OfflineRecognizer {
    static createAsync(config: OfflineRecognizerConfig): Promise<OfflineRecognizer>;
    createStream(hotwords?: string): OfflineStream;
    decode(stream: OfflineStream): void;
    decodeAsync(stream: OfflineStream): Promise<OfflineRecognizerResult>;
    getResult(stream: OfflineStream): OfflineRecognizerResult;
  }

  export interface OfflineTtsKokoroModelConfig {
    model?: string;
    voices?: string;
    tokens?: string;
    dataDir?: string;
    lexicon?: string;
    lang?: string;
    lengthScale?: number;
  }

  export interface OfflineTtsConfig {
    model?: {
      kokoro?: OfflineTtsKokoroModelConfig;
      numThreads?: number;
      provider?: string;
      debug?: number;
    };
    maxNumSentences?: number;
    silenceScale?: number;
  }

  export class OfflineTts {
    static createAsync(config: OfflineTtsConfig): Promise<OfflineTts>;
    readonly numSpeakers: number;
    readonly sampleRate: number;
    generateAsync(request: { text: string; sid: number; speed: number; enableExternalBuffer?: boolean }): Promise<Waveform>;
  }
}
