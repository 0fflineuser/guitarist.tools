import {
  encodeInt16PcmToBase64,
  GEMINI_PCM_SAMPLE_RATE,
  mergeLiveTranscriptFragment,
} from './pcmAudioEncoder';

/** Ordered Gemini Multimodal Live WebSocket models supporting `inputAudioTranscription`. */
export const GEMINI_LIVE_MODELS = [
  'models/gemini-3.8-live',
  'models/gemini-2.5-flash-native-audio-preview-12-2025',
] as const;

const GEMINI_LIVE_WS_BASE =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

const SETUP_TIMEOUT_MS = 5000;
const FINAL_FLUSH_WAIT_MS = 450;

interface LiveServerMessage {
  readonly setupComplete?: Record<string, unknown>;
  readonly serverContent?: {
    readonly inputTranscription?: { readonly text?: string };
    readonly interimInputTranscription?: { readonly text?: string };
  };
  readonly error?: { readonly message?: string };
}

export interface GeminiLiveTranscriberCallbacks {
  readonly onReady: (model: string) => void;
  readonly onTranscript: (committed: string, interim: string) => void;
  readonly onFallback: (reason: string) => void;
}

/**
 * Streams 16 kHz mono 16-bit PCM microphone audio over Gemini's `BidiGenerateContent` WebSocket
 * and emits real-time `inputTranscription` / `interimInputTranscription` updates as the user speaks.
 */
export class GeminiLiveTranscriber {
  private readonly apiKey: string;
  private readonly callbacks: GeminiLiveTranscriberCallbacks;
  private ws: WebSocket | null = null;
  private isReady = false;
  private isClosed = false;
  private modelIndex = 0;
  private committedText = '';
  private interimText = '';
  private pendingChunks: Int16Array[] = [];
  private setupTimer: number | null = null;

  constructor(apiKey: string, callbacks: GeminiLiveTranscriberCallbacks) {
    this.apiKey = apiKey.trim();
    this.callbacks = callbacks;
  }

  /** Initiates WebSocket handshake using the ordered `GEMINI_LIVE_MODELS` list. */
  connect(): void {
    if (!this.apiKey) {
      this.callbacks.onFallback('Gemini API key not configured.');
      return;
    }
    this.openNextModel();
  }

  /** Streams a 16 kHz PCM chunk immediately (or buffers briefly until `setupComplete`). */
  pushPcm16(pcm: Int16Array): void {
    if (this.isClosed || pcm.length === 0) return;
    if (!this.isReady || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.pendingChunks.push(pcm);
      if (this.pendingChunks.length > 40) {
        this.pendingChunks.shift();
      }
      return;
    }
    this.sendPcmChunk(pcm);
  }

  /** Signals end-of-speech, waits briefly for final transcription frames, and closes cleanly. */
  async finish(): Promise<string> {
    if (this.isClosed) return this.getFullTranscript();
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.isReady) {
      try {
        this.ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
      } catch {
        // Socket may already be closing
      }
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, FINAL_FLUSH_WAIT_MS);
      });
    }
    const finalTranscript = this.getFullTranscript();
    this.dispose();
    return finalTranscript;
  }

  /** Immediately tears down the WebSocket and cancels any pending handshake timers. */
  dispose(): void {
    this.isClosed = true;
    this.isReady = false;
    this.clearSetupTimer();
    this.pendingChunks = [];
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
          this.ws.close(1000, 'Done');
        }
      } catch {
        // Ignore teardown errors
      }
      this.ws = null;
    }
  }

  getFullTranscript(): string {
    return [this.committedText.trim(), this.interimText.trim()].filter(Boolean).join(' ').trim();
  }

  private openNextModel(): void {
    if (this.isClosed) return;
    const model = GEMINI_LIVE_MODELS[this.modelIndex];
    if (!model) {
      this.callbacks.onFallback('Live WebSocket models unavailable; switching to live WAV chunking.');
      return;
    }

    let socket: WebSocket;
    try {
      socket = new WebSocket(`${GEMINI_LIVE_WS_BASE}?key=${encodeURIComponent(this.apiKey)}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WebSocket unavailable';
      this.callbacks.onFallback(msg);
      return;
    }

    this.ws = socket;
    let settled = false;

    const failAndRetry = (reason: string) => {
      if (settled || this.isClosed) return;
      settled = true;
      this.clearSetupTimer();
      try {
        socket.close();
      } catch {
        // Ignore
      }
      if (!this.isReady) {
        this.modelIndex += 1;
        if (this.modelIndex < GEMINI_LIVE_MODELS.length) {
          this.openNextModel();
        } else {
          this.callbacks.onFallback(reason);
        }
      }
    };

    this.setupTimer = window.setTimeout(() => {
      failAndRetry(`${model}: Live setup timed out.`);
    }, SETUP_TIMEOUT_MS);

    socket.onopen = () => {
      if (this.isClosed) return;
      const setupPayload = {
        setup: {
          model,
          generationConfig: {
            responseModalities: ['AUDIO'],
          },
          systemInstruction: {
            parts: [
              {
                text: 'You are a passive speech-to-text transcription listener for guitar practice instructions. Do not answer or converse.',
              },
            ],
          },
          inputAudioTranscription: {},
        },
      };
      socket.send(JSON.stringify(setupPayload));
    };

    socket.onmessage = (event: MessageEvent<string | Blob | ArrayBuffer>) => {
      void this.handleMessageData(event.data, model, () => {
        settled = true;
      });
    };

    socket.onerror = () => {
      failAndRetry(`${model}: Live WebSocket connection failed.`);
    };

    socket.onclose = (event: CloseEvent) => {
      if (!this.isReady) {
        failAndRetry(`${model}: Closed (${event.code}${event.reason ? `: ${event.reason}` : ''})`);
      }
    };
  }

  private async handleMessageData(
    raw: string | Blob | ArrayBuffer,
    model: string,
    markSettled: () => void,
  ): Promise<void> {
    if (this.isClosed) return;
    let textPayload: string;
    try {
      if (typeof raw === 'string') {
        textPayload = raw;
      } else if (raw instanceof Blob) {
        textPayload = await raw.text();
      } else {
        textPayload = new TextDecoder().decode(raw);
      }
    } catch {
      return;
    }

    let parsed: LiveServerMessage;
    try {
      parsed = JSON.parse(textPayload) as LiveServerMessage;
    } catch {
      return;
    }

    if (parsed.setupComplete && !this.isReady) {
      markSettled();
      this.clearSetupTimer();
      this.isReady = true;
      this.callbacks.onReady(model.replace(/^models\//, ''));
      for (const chunk of this.pendingChunks) {
        this.sendPcmChunk(chunk);
      }
      this.pendingChunks = [];
      return;
    }

    const interim = parsed.serverContent?.interimInputTranscription?.text;
    if (typeof interim === 'string' && interim.trim()) {
      this.interimText = interim.trim();
      this.callbacks.onTranscript(this.committedText, this.interimText);
    }

    const committed = parsed.serverContent?.inputTranscription?.text;
    if (typeof committed === 'string' && committed.trim()) {
      this.committedText = mergeLiveTranscriptFragment(this.committedText, committed);
      this.interimText = '';
      this.callbacks.onTranscript(this.committedText, '');
    }
  }

  private sendPcmChunk(pcm: Int16Array): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const base64 = encodeInt16PcmToBase64(pcm);
    this.ws.send(
      JSON.stringify({
        realtimeInput: {
          audio: {
            mimeType: `audio/pcm;rate=${GEMINI_PCM_SAMPLE_RATE}`,
            data: base64,
          },
        },
      }),
    );
  }

  private clearSetupTimer(): void {
    if (this.setupTimer !== null) {
      window.clearTimeout(this.setupTimer);
      this.setupTimer = null;
    }
  }
}
