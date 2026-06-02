import { expect, test, type Page } from "@playwright/test";

type VoiceMockOptions = {
  speechRecognition?: boolean;
  mediaPermission?: "granted" | "denied";
  audio?: boolean;
};

type RouteCounters = {
  getHomeCreateRequests(): number;
  getTaskMessageRequests(): number;
  getForbiddenRequests(): string[];
};

type MockSpeechRecognitionInstance = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: { resultIndex: number; results: unknown[] }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onend: (() => void) | null;
  startCalls: number;
  stopCalls: number;
  abortCalls: number;
  start(): void;
  stop(): void;
  abort(): void;
};

declare global {
  interface Window {
    __voiceRecognitionInstances?: MockSpeechRecognitionInstance[];
    __voiceStoppedTracks?: number[];
    __voiceAudioSamples?: number;
    __voiceAudioContextCloseCount?: number;
    __voiceAudioConnections?: Array<{ streamId: string; target: string }>;
    webkitAudioContext?: typeof AudioContext;
    webkitSpeechRecognition?: new () => MockSpeechRecognitionInstance;
    SpeechRecognition?: new () => MockSpeechRecognitionInstance;
  }
}

const appBaseUrl = process.env.VELA_WEB_BASE_URL ?? "http://127.0.0.1:5173";
const unsupportedCopy = "当前浏览器不支持网页内语音识别，可继续手动输入或使用系统语音输入";
const fixtureTaskId = "voice-fixture";
const fixtureSnapshot = {
  task: {
    id: fixtureTaskId,
    title: "Voice fixture",
    stage: "failed",
    createdAt: "2026-05-24T00:00:00.000Z",
    updatedAt: "2026-05-24T00:00:00.000Z"
  },
  artifacts: [],
  events: [],
  transcript: [{ id: "event-1", role: "user", text: "文章详情页新增字数统计" }],
  permissions: [],
  controls: {
    canAcceptPlan: false,
    canRun: false,
    canStop: false,
    canVerify: false,
    canRetry: false,
    canCreatePr: false
  },
  pr: { status: "not_ready", url: null },
  runtime: {
    status: "executing",
    worktree: { branch: "task/voice-fixture" },
    controls: { canSteer: true, canStop: true, canCreatePr: false }
  }
};

async function installVoiceMocks(page: Page, options: VoiceMockOptions = {}) {
  await page.addInitScript((mockOptions) => {
    const settings = {
      speechRecognition: true,
      mediaPermission: "granted",
      audio: true,
      ...mockOptions
    };

    window.__voiceRecognitionInstances = [];
    window.__voiceStoppedTracks = [];
    window.__voiceAudioSamples = 0;
    window.__voiceAudioContextCloseCount = 0;
    window.__voiceAudioConnections = [];

    class MockSpeechRecognition implements MockSpeechRecognitionInstance {
      lang: string;
      continuous: boolean;
      interimResults: boolean;
      onstart: (() => void) | null;
      onresult: ((event: { resultIndex: number; results: unknown[] }) => void) | null;
      onerror: ((event: unknown) => void) | null;
      onend: (() => void) | null;
      startCalls: number;
      stopCalls: number;
      abortCalls: number;

      constructor() {
        this.lang = "";
        this.continuous = false;
        this.interimResults = false;
        this.onstart = null;
        this.onresult = null;
        this.onerror = null;
        this.onend = null;
        this.startCalls = 0;
        this.stopCalls = 0;
        this.abortCalls = 0;
        window.__voiceRecognitionInstances!.push(this);
      }

      start() {
        this.startCalls += 1;
        queueMicrotask(() => this.onstart?.());
      }

      stop() {
        this.stopCalls += 1;
        queueMicrotask(() => this.onend?.());
      }

      abort() {
        this.abortCalls += 1;
      }
    }

    if (settings.speechRecognition) {
      Object.defineProperty(window, "SpeechRecognition", {
        configurable: true,
        writable: true,
        value: MockSpeechRecognition
      });
      Object.defineProperty(window, "webkitSpeechRecognition", {
        configurable: true,
        writable: true,
        value: MockSpeechRecognition
      });
    } else {
      Object.defineProperty(window, "SpeechRecognition", {
        configurable: true,
        writable: true,
        value: undefined
      });
      Object.defineProperty(window, "webkitSpeechRecognition", {
        configurable: true,
        writable: true,
        value: undefined
      });
    }

    Object.defineProperty(window.navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          if (settings.mediaPermission === "denied") {
            const error = new Error("麦克风权限被拒绝");
            error.name = "NotAllowedError";
            throw error;
          }

          const track = {
            kind: "audio",
            readyState: "live",
            stopCalls: 0,
            stop() {
              this.stopCalls += 1;
              this.readyState = "ended";
              window.__voiceStoppedTracks!.push(this.stopCalls);
            }
          };

          return {
            id: "fake-stream",
            active: true,
            getTracks() {
              return [track];
            },
            getAudioTracks() {
              return [track];
            }
          };
        }
      }
    });

    class MockAnalyserNode {
      fftSize: number;
      frequencyBinCount: number;
      private sampleTick: number;

      constructor() {
        this.fftSize = 256;
        this.frequencyBinCount = 128;
        this.sampleTick = 0;
      }

      getByteTimeDomainData(samples: Uint8Array) {
        this.sampleTick += 1;
        window.__voiceAudioSamples! += 1;
        for (let sampleIndex = 0; sampleIndex < samples.length; sampleIndex += 1) {
          const wave = Math.sin((sampleIndex + this.sampleTick * 9) / 6);
          samples[sampleIndex] = Math.max(0, Math.min(255, Math.round(128 + wave * 64)));
        }
      }
    }

    class MockAudioContext {
      state: "running" | "closed" | "suspended";

      constructor() {
        this.state = "running";
      }

      createAnalyser() {
        return new MockAnalyserNode();
      }

      createMediaStreamSource(stream: { id: string }) {
        return {
          connect(target: { constructor: { name: string } }) {
            window.__voiceAudioConnections!.push({ streamId: stream.id, target: target.constructor.name });
          }
        };
      }

      close() {
        this.state = "closed";
        window.__voiceAudioContextCloseCount! += 1;
        return Promise.resolve();
      }

      suspend() {
        this.state = "suspended";
        return Promise.resolve();
      }
    }

    if (settings.audio) {
      Object.defineProperty(window, "AudioContext", {
        configurable: true,
        writable: true,
        value: MockAudioContext
      });
      Object.defineProperty(window, "webkitAudioContext", {
        configurable: true,
        writable: true,
        value: MockAudioContext
      });
    }
  }, options);
}

async function setupApiRoutes(page: Page): Promise<RouteCounters> {
  let homeCreateRequests = 0;
  let taskMessageRequests = 0;
  const forbiddenRequests: string[] = [];

  page.on("request", (request) => {
    const url = request.url();
    if (/\/api\/.+(asr|speech|provider|openai|doubao|volc|api[_-]?key)/i.test(url)) {
      forbiddenRequests.push(url);
    }
  });

  await page.route("**/api/tasks", async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      await route.fulfill({ json: { tasks: [] } });
      return;
    }
    if (request.method() === "POST") {
      homeCreateRequests += 1;
      await route.fulfill({
        json: {
          task: {
            id: "created-from-test",
            title: "Voice task fixture",
            stage: "created",
            createdAt: "2026-05-31T00:00:00.000Z",
            updatedAt: "2026-05-31T00:00:00.000Z",
            archivedAt: null
          }
        }
      });
      return;
    }
    await route.fallback();
  });

  await page.route(`**/api/tasks/${fixtureTaskId}/snapshot`, async (route) => {
    await route.fulfill({ json: fixtureSnapshot });
  });

  await page.route(`**/api/tasks/${fixtureTaskId}/stream?live=1`, async (route) => {
    await route.fulfill({
      status: 200,
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache"
      },
      body: ": voice fixture stream\n\n"
    });
  });

  await page.route(`**/api/tasks/${fixtureTaskId}/messages`, async (route) => {
    taskMessageRequests += 1;
    await route.fulfill({ json: {} });
  });

  return {
    getHomeCreateRequests: () => homeCreateRequests,
    getTaskMessageRequests: () => taskMessageRequests,
    getForbiddenRequests: () => forbiddenRequests
  };
}

async function openHomePage(page: Page, options: VoiceMockOptions = {}) {
  const counters = await setupApiRoutes(page);
  await installVoiceMocks(page, options);
  await page.goto(`${appBaseUrl}/`);
  await expect(page.getByRole("textbox", { name: "描述任务" })).toBeVisible();
  return counters;
}

async function openTaskPage(page: Page, options: VoiceMockOptions = {}) {
  const counters = await setupApiRoutes(page);
  await installVoiceMocks(page, options);
  await page.goto(`${appBaseUrl}/tasks/${fixtureTaskId}`);
  await expect(page.getByText("文章详情页新增字数统计", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("textbox", { name: "请求更改或提出问题" })).toBeVisible();
  return counters;
}

async function placeCursorAtEnd(locator: ReturnType<Page["getByRole"]>) {
  await locator.evaluate((element) => {
    const textarea = element as HTMLTextAreaElement;
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    textarea.dispatchEvent(new Event("select", { bubbles: true }));
  });
}

async function startVoice(page: Page, micName: RegExp = /语音/) {
  const micButton = page.getByRole("button", { name: micName }).first();
  await micButton.click();
  await expect.poll(() => page.evaluate(() => window.__voiceRecognitionInstances?.length ?? 0)).toBeGreaterThan(0);
  return micButton;
}

async function emitFinalTranscript(page: Page, transcript: string) {
  await page.evaluate((finalTranscript) => {
    const recognition = window.__voiceRecognitionInstances!.at(-1);
    if (!recognition?.onresult) {
      throw new Error("No active mock recognition result handler");
    }
    const result = [{ transcript: finalTranscript }] as Array<{ transcript: string }> & { isFinal: boolean };
    result.isFinal = true;
    recognition.onresult({ resultIndex: 0, results: [result] });
  }, transcript);
}

async function firstWaveformBarStyle(page: Page) {
  return page.locator(".inline-waveform .inline-waveform-bar").first().evaluate((element) => element.getAttribute("style") ?? "");
}

test.describe("browser native voice input", () => {
  test("HomePage inserts final Mandarin transcript at the cursor, animates waveform, and does not auto-submit", async ({ page }) => {
    const counters = await openHomePage(page);
    const requirement = page.getByRole("textbox", { name: "描述任务" });
    await requirement.fill("给文章详情页加");
    await placeCursorAtEnd(requirement);

    const initialWaveformStyle = await firstWaveformBarStyle(page);
    await startVoice(page, /开始.*语音|语音/);
    await expect(page.locator(".inline-waveform")).toHaveAttribute("data-active", "true");
    await expect.poll(() => firstWaveformBarStyle(page)).not.toBe(initialWaveformStyle);

    await emitFinalTranscript(page, "字数统计和预计阅读时间");

    await expect(requirement).toHaveValue("给文章详情页加字数统计和预计阅读时间");
    expect(counters.getHomeCreateRequests()).toBe(0);
    expect(counters.getForbiddenRequests()).toEqual([]);
  });

  test("TaskInput inserts final Mandarin transcript and waits for explicit Send before posting", async ({ page }) => {
    const counters = await openTaskPage(page);
    const message = page.getByRole("textbox", { name: "请求更改或提出问题" });
    await message.fill("给文章详情页加");
    await placeCursorAtEnd(message);

    await startVoice(page, /任务.*语音|语音/);
    await emitFinalTranscript(page, "字数统计和预计阅读时间");

    await expect(message).toHaveValue("给文章详情页加字数统计和预计阅读时间");
    expect(counters.getTaskMessageRequests()).toBe(0);
    await page.getByRole("button", { name: /发送/ }).click();
    await expect.poll(counters.getTaskMessageRequests).toBe(1);
    expect(counters.getForbiddenRequests()).toEqual([]);
  });

  test("existing controls and typed text survive voice start and stop on both composers", async ({ page }) => {
    await openHomePage(page);
    const requirement = page.getByRole("textbox", { name: "描述任务" });
    await requirement.fill("已有文字");
    await placeCursorAtEnd(requirement);
    await expect(page.getByRole("button", { name: "添加上下文" })).toBeVisible();
    const homeMic = await startVoice(page, /开始.*语音|语音/);
    await homeMic.click();
    await expect(requirement).toHaveValue("已有文字");
    await expect(page.getByRole("button", { name: "添加上下文" })).toBeVisible();

    await page.goto(`${appBaseUrl}/tasks/${fixtureTaskId}`);
    await expect(page.getByRole("textbox", { name: "请求更改或提出问题" })).toBeVisible();
    const message = page.getByRole("textbox", { name: "请求更改或提出问题" });
    await message.fill("已有任务输入");
    await placeCursorAtEnd(message);
    const taskMic = await startVoice(page, /任务.*语音|语音/);
    await taskMic.click();
    await expect(message).toHaveValue("已有任务输入");
    await expect(page.locator(".task-input-voice-actions")).toBeVisible();
  });

  test("@negative unsupported SpeechRecognition reports required copy while preserving HomePage text and focus", async ({ page }) => {
    await openHomePage(page, { speechRecognition: false });
    const requirement = page.getByRole("textbox", { name: "描述任务" });
    await requirement.fill("已有文字");
    await placeCursorAtEnd(requirement);

    await page.getByRole("button", { name: /语音/ }).first().click();

    await expect(page.getByText(unsupportedCopy)).toBeVisible();
    await expect(requirement).toHaveValue("已有文字");
    await expect(requirement).toBeFocused();
  });

  test("@negative permission denial preserves TaskInput typing and leaves Send usable", async ({ page }) => {
    const counters = await openTaskPage(page, { mediaPermission: "denied" });
    const message = page.getByRole("textbox", { name: "请求更改或提出问题" });
    await message.fill("已有文字");
    await placeCursorAtEnd(message);

    await page.getByRole("button", { name: /语音/ }).first().click();

    await expect(page.getByText("麦克风权限被拒绝")).toBeVisible();
    await expect(message).toHaveValue("已有文字");
    await page.getByRole("button", { name: /发送/ }).click();
    await expect.poll(counters.getTaskMessageRequests).toBe(1);
  });

  test("@cleanup Escape cancels without clearing committed draft text or collapse layout on HomePage", async ({ page }) => {
    await openHomePage(page);
    const requirement = page.getByRole("textbox", { name: "描述任务" });
    await requirement.fill("已有文字");
    await placeCursorAtEnd(requirement);

    await startVoice(page, /语音/);
    await page.evaluate((interim) => {
      const recognition = window.__voiceRecognitionInstances!.at(-1);
      if (!recognition?.onresult) throw new Error("No handler");
      const result = [{ transcript: interim }] as any;
      result.isFinal = false;
      recognition.onresult({ resultIndex: 0, results: [result] });
    }, "临时");

    await page.keyboard.press("Escape");

    await expect(requirement).toHaveValue("已有文字");
    await expect(page.locator(".composer-icon-button[data-voice-active=\"true\"]")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "开始语音输入" })).toBeVisible();
    await expect(page.getByRole("button", { name: "添加上下文" })).toBeVisible();
  });

  test("@cleanup cancelVoice stops recognition and cleans media tracks on same page", async ({ page }) => {
    await openHomePage(page);
    const requirement = page.getByRole("textbox", { name: "描述任务" });
    await requirement.fill("已有文字");
    await placeCursorAtEnd(requirement);

    await startVoice(page, /语音/);

    await page.getByRole("button", { name: /停止/ }).first().click();

    const abortCalls = await page.evaluate(() => {
      const inst = window.__voiceRecognitionInstances?.at(-1) ?? {};
      return (inst as any).abortCalls ?? 0;
    });
    const stopCalls = await page.evaluate(() => {
      const inst = window.__voiceRecognitionInstances?.at(-1) ?? {};
      return (inst as any).stopCalls ?? 0;
    });
    const trackStops = await page.evaluate(() => window.__voiceStoppedTracks?.length ?? 0);

    expect(abortCalls + stopCalls).toBeGreaterThan(0);
    expect(trackStops).toBeGreaterThan(0);
    await expect(page.locator(".composer-icon-button[data-voice-active=\"true\"]")).toHaveCount(0);
  });
});
