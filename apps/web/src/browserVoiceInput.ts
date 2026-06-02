import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

export type VoiceStatus = "idle" | "starting" | "listening" | "transcribing" | "denied" | "unsupported" | "error";

export const voiceStatuses = ["idle", "starting", "listening", "transcribing", "denied", "unsupported", "error"] as const satisfies readonly VoiceStatus[];

export type ComposerSelection = { start: number; end: number };

export type VoiceInsertion = {
  beforeText: string;
  afterText: string;
  finalText: string;
  interimText: string;
  selection: ComposerSelection;
};

export type ComposerState = {
  draftText: string;
  selection: ComposerSelection;
  isFocused: boolean;
  isExpanded: boolean;
};

export type VoiceState = {
  status: VoiceStatus;
  message: string | null;
  levels: number[];
  insertion: VoiceInsertion | null;
};

type TranscriptAlternative = { transcript: string };

type BrowserSpeechRecognitionResult = {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: TranscriptAlternative | undefined;
};

type BrowserSpeechRecognitionResultList = {
  readonly length: number;
  [index: number]: BrowserSpeechRecognitionResult | undefined;
};

type BrowserSpeechRecognitionEvent = {
  readonly resultIndex: number;
  readonly results: BrowserSpeechRecognitionResultList;
};

type BrowserSpeechRecognitionErrorEvent = {
  readonly error?: string;
  readonly message?: string;
};

type BrowserSpeechRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

export type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

type BrowserVoiceInputOptions = {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  draftText: string;
  setDraftText: (draftText: string) => void;
  getSelection: () => ComposerSelection;
  onUnsupportedMessage?: (message: string) => void;
};

type BrowserVoiceInputController = {
  voiceState: VoiceState;
  startVoice: () => Promise<void>;
  stopVoice: () => void;
  cancelVoice: () => void;
};

type WindowWithAudio = Window & {
  AudioContext?: typeof AudioContext;
};

const unsupportedMessage = "当前浏览器不支持网页内语音识别，可继续手动输入或使用系统语音输入";
const emptyLevels = Array.from({ length: 12 }, () => 0);

export function getSpeechRecognitionConstructor(win: Window): BrowserSpeechRecognitionConstructor | null {
  return ((win as any).SpeechRecognition || (win as any).webkitSpeechRecognition || null) as BrowserSpeechRecognitionConstructor | null;
}

export function isMicrophonePermissionDenied(error: unknown): boolean {
  return error instanceof Error && (error.name === "NotAllowedError" || error.name === "NotReadableError");
}

export function createVoiceInsertion(draftText: string, selection: ComposerSelection): VoiceInsertion {
  return {
    beforeText: draftText.slice(0, selection.start),
    afterText: draftText.slice(selection.end),
    finalText: "",
    interimText: "",
    selection
  };
}

export function voiceDisplayText(insertion: VoiceInsertion | null): string | null {
  if (!insertion) {
    return null;
  }

  return `${insertion.beforeText}${insertion.finalText}${insertion.interimText}${insertion.afterText}`;
}

export function commitVoiceFinal(insertion: VoiceInsertion): string {
  return `${insertion.beforeText}${insertion.finalText}${insertion.afterText}`;
}

export function useBrowserVoiceInput({
  textareaRef,
  draftText,
  setDraftText,
  getSelection,
  onUnsupportedMessage
}: BrowserVoiceInputOptions): BrowserVoiceInputController {
  const [voiceState, setVoiceState] = useState<VoiceState>({
    status: "idle",
    message: null,
    levels: emptyLevels,
    insertion: null
  });
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const insertionRef = useRef<VoiceInsertion | null>(null);
  const statusRef = useRef<VoiceStatus>("idle");

  const updateVoiceState = useCallback((patch: Partial<VoiceState> & { status?: VoiceStatus }) => {
    if (patch.status) {
      statusRef.current = patch.status;
    }
    setVoiceState((current) => ({ ...current, ...patch }));
  }, []);

  const cancelAnimation = useCallback(() => {
    if (animationFrameRef.current !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(animationFrameRef.current);
    }
    animationFrameRef.current = null;
  }, []);

  const cleanupAudio = useCallback(() => {
    cancelAnimation();
    analyserRef.current = null;

    const stream = streamRef.current;
    streamRef.current = null;
    stream?.getTracks().forEach((track) => track.stop());

    const audioContext = audioContextRef.current;
    audioContextRef.current = null;
    if (audioContext && audioContext.state !== "closed") {
      void audioContext.close().catch(() => {
        if (audioContext.state !== "closed") {
          void audioContext.suspend().catch(() => undefined);
        }
      });
    }
  }, [cancelAnimation]);

  const clearRecognition = useCallback((mode: "abort" | "stop" | "detach") => {
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (!recognition) {
      return;
    }

    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    if (mode === "abort") {
      recognition.abort();
    } else if (mode === "stop") {
      recognition.stop();
    }
  }, []);

  const clearInsertion = useCallback(() => {
    if (insertionRef.current) {
      insertionRef.current = { ...insertionRef.current, interimText: "" };
    }
    insertionRef.current = null;
  }, []);

  const cancelVoice = useCallback(() => {
    clearRecognition("abort");
    cleanupAudio();
    clearInsertion();
    updateVoiceState({ status: "idle", message: null, levels: emptyLevels, insertion: null });
  }, [clearInsertion, clearRecognition, cleanupAudio, updateVoiceState]);

  const stopVoice = useCallback(() => {
    if (!recognitionRef.current) {
      clearInsertion();
      updateVoiceState({ status: "idle", insertion: null, levels: emptyLevels });
      cleanupAudio();
      return;
    }

    statusRef.current = "transcribing";
    setVoiceState((current) => ({ ...current, status: "transcribing", message: null }));
    recognitionRef.current.stop();
  }, [clearInsertion, cleanupAudio, updateVoiceState]);

  const setError = useCallback((message: string) => {
    clearRecognition("detach");
    cleanupAudio();
    clearInsertion();
    updateVoiceState({ status: "error", message, levels: emptyLevels, insertion: null });
  }, [clearInsertion, clearRecognition, cleanupAudio, updateVoiceState]);

  const sampleWaveform = useCallback(() => {
    const analyser = analyserRef.current;
    if (!analyser || typeof window === "undefined") {
      return;
    }

    const samples = new Uint8Array(analyser.frequencyBinCount);
    const draw = () => {
      const activeAnalyser = analyserRef.current;
      if (!activeAnalyser) {
        return;
      }

      activeAnalyser.getByteTimeDomainData(samples);
      const bucketSize = Math.max(1, Math.floor(samples.length / 12));
      const levels = Array.from({ length: 12 }, (_, index) => {
        const start = index * bucketSize;
        const end = index === 11 ? samples.length : Math.min(samples.length, start + bucketSize);
        let peak = 0;
        for (let sampleIndex = start; sampleIndex < end; sampleIndex += 1) {
          peak = Math.max(peak, Math.abs((samples[sampleIndex] ?? 128) - 128));
        }
        return Math.min(100, Math.round((peak / 128) * 100));
      });
      setVoiceState((current) => ({ ...current, levels }));
      animationFrameRef.current = window.requestAnimationFrame(draw);
    };

    draw();
  }, []);

  const startVoice = useCallback(async () => {
    if (typeof window === "undefined") {
      onUnsupportedMessage?.(unsupportedMessage);
      updateVoiceState({ status: "unsupported", message: unsupportedMessage, levels: emptyLevels, insertion: null });
      return;
    }

    updateVoiceState({ status: "starting", message: null, levels: emptyLevels, insertion: null });
    const SpeechRecognitionConstructor = getSpeechRecognitionConstructor(window);
    if (!SpeechRecognitionConstructor) {
      onUnsupportedMessage?.(unsupportedMessage);
      updateVoiceState({ status: "unsupported", message: unsupportedMessage, levels: emptyLevels, insertion: null });
      return;
    }

    if (!window.navigator.mediaDevices?.getUserMedia) {
      setError("无法访问麦克风权限");
      return;
    }

    clearRecognition("abort");
    cleanupAudio();

    const insertion = createVoiceInsertion(draftText, getSelection());
    insertionRef.current = insertion;
    updateVoiceState({ status: "starting", message: null, levels: emptyLevels, insertion });

    let stream: MediaStream;
    try {
      stream = await window.navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      clearInsertion();
      if (isMicrophonePermissionDenied(error)) {
        updateVoiceState({ status: "denied", message: "麦克风权限被拒绝", levels: emptyLevels, insertion: null });
        return;
      }
      setError(error instanceof Error ? error.message : "无法访问麦克风权限");
      return;
    }

    try {
      const audioWindow = window as WindowWithAudio;
      const AudioContextConstructor = audioWindow.AudioContext;
      if (!AudioContextConstructor) {
        stream.getTracks().forEach((track) => track.stop());
        setError("当前浏览器无法创建音频波形");
        return;
      }

      const audioContext = new AudioContextConstructor();
      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      streamRef.current = stream;
      audioContextRef.current = audioContext;
      analyserRef.current = analyser;
    } catch (error) {
      stream.getTracks().forEach((track) => track.stop());
      setError(error instanceof Error ? error.message : "无法启动语音波形");
      return;
    }

    const recognition = new SpeechRecognitionConstructor();
    recognition.lang = "zh-CN";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      const currentInsertion = insertionRef.current;
      if (!currentInsertion) {
        return;
      }

      let finalTextChanged = false;
      const interimSegments: string[] = [];
      for (let resultIndex = event.resultIndex; resultIndex < event.results.length; resultIndex += 1) {
        const result = event.results[resultIndex];
        const transcript = result?.[0]?.transcript ?? "";
        if (!result) {
          continue;
        }
        if (result.isFinal) {
          if (transcript.trim()) {
            currentInsertion.finalText += transcript;
            finalTextChanged = true;
          }
        } else {
          interimSegments.push(transcript);
        }
      }

      currentInsertion.interimText = interimSegments.join("");
      const nextInsertion = { ...currentInsertion };
      insertionRef.current = nextInsertion;
      updateVoiceState({ insertion: nextInsertion });
      if (finalTextChanged) {
        setDraftText(commitVoiceFinal(nextInsertion));
      }
    };
    recognition.onerror = (event) => {
      setError(event.message || event.error || "语音识别失败");
    };
    recognition.onend = () => {
      cleanupAudio();
      clearInsertion();
      if (statusRef.current === "transcribing" || statusRef.current === "listening") {
        updateVoiceState({ status: "idle", message: null, levels: emptyLevels, insertion: null });
      }
      recognitionRef.current = null;
    };

    try {
      recognitionRef.current = recognition;
      recognition.start();
    } catch (error) {
      recognitionRef.current = null;
      setError(error instanceof Error ? error.message : "无法启动语音识别");
      return;
    }

    textareaRef.current?.focus();
    updateVoiceState({ status: "listening", message: null, insertion: insertionRef.current });
    sampleWaveform();
  }, [
    cleanupAudio,
    clearInsertion,
    clearRecognition,
    draftText,
    getSelection,
    onUnsupportedMessage,
    sampleWaveform,
    setDraftText,
    setError,
    textareaRef,
    updateVoiceState
  ]);

  useEffect(() => () => cancelVoice(), [cancelVoice]);

  return { voiceState, startVoice, stopVoice, cancelVoice };
}
