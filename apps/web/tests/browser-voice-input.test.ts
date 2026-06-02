import { describe, expect, it } from "vitest";
import {
  commitVoiceFinal,
  createVoiceInsertion,
  getSpeechRecognitionConstructor,
  isMicrophonePermissionDenied,
  voiceDisplayText,
  voiceStatuses
} from "../src/browserVoiceInput.js";

describe("browser voice input helpers", () => {
  it("creates insertion slices from the current composer selection", () => {
    const insertion = createVoiceInsertion("给文章详情页加标题", { start: 7, end: 7 });

    expect(insertion).toEqual({
      beforeText: "给文章详情页加",
      afterText: "标题",
      finalText: "",
      interimText: "",
      selection: { start: 7, end: 7 }
    });
  });

  it("builds display text with final text before interim text", () => {
    const insertion = createVoiceInsertion("给文章详情页加标题", { start: 7, end: 7 });
    insertion.finalText = "字数统计";
    insertion.interimText = "和预计阅读时间";

    expect(voiceDisplayText(insertion)).toBe("给文章详情页加字数统计和预计阅读时间标题");
  });

  it("returns null display text when there is no active insertion", () => {
    expect(voiceDisplayText(null)).toBeNull();
  });

  it("commits only final transcript text into the draft", () => {
    const insertion = createVoiceInsertion("给文章详情页加", { start: 7, end: 7 });
    insertion.finalText = "字数统计和预计阅读时间";
    insertion.interimText = "不会提交";

    expect(commitVoiceFinal(insertion)).toBe("给文章详情页加字数统计和预计阅读时间");
  });

  it("exposes the refined voice input statuses", () => {
    expect(voiceStatuses).toEqual(["idle", "starting", "listening", "transcribing", "denied", "unsupported", "error"]);
    expect(voiceStatuses).not.toContain("checking_support");
    expect(voiceStatuses).not.toContain("requesting_permission");
    expect(voiceStatuses).not.toContain("stopping");
  });

  it("recognizes browser microphone permission failures as denied", () => {
    const notAllowed = new Error("blocked");
    notAllowed.name = "NotAllowedError";
    const notReadable = new Error("busy");
    notReadable.name = "NotReadableError";

    expect(isMicrophonePermissionDenied(notAllowed)).toBe(true);
    expect(isMicrophonePermissionDenied(notReadable)).toBe(true);
    expect(isMicrophonePermissionDenied(new Error("other"))).toBe(false);
  });

  it("returns null when browser speech recognition constructors are unsupported", () => {
    expect(getSpeechRecognitionConstructor({} as Window)).toBeNull();
  });

  it("detects the standard SpeechRecognition constructor", () => {
    function SpeechRecognitionStub() {}
    const win = { SpeechRecognition: SpeechRecognitionStub } as unknown as Window;

    expect(getSpeechRecognitionConstructor(win)).toBe(SpeechRecognitionStub);
  });

  it("detects the webkit SpeechRecognition constructor fallback", () => {
    function WebkitSpeechRecognitionStub() {}
    const win = { webkitSpeechRecognition: WebkitSpeechRecognitionStub } as unknown as Window;

    expect(getSpeechRecognitionConstructor(win)).toBe(WebkitSpeechRecognitionStub);
  });
});
