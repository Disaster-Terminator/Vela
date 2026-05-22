import { createVelaApiClient } from "./apiClient.js";
import { renderHomeView, renderTaskView, taskPageViewModelFromSnapshot } from "./index.js";
import "./styles.css";

const api = createVelaApiClient();
const root = document.querySelector<HTMLDivElement>("#app");

if (!root) {
  throw new Error("Missing #app root");
}

const appRoot = root;

void renderRoute();

window.addEventListener("popstate", () => {
  void renderRoute();
});

async function renderRoute(): Promise<void> {
  const taskId = taskIdFromPath(location.pathname);
  if (!taskId) {
    renderHome();
    return;
  }

  await renderTask(taskId);
}

function renderHome(): void {
  appRoot.innerHTML = renderHomeView();
  const form = appRoot.querySelector<HTMLFormElement>('[data-vela-api="create-task"]');
  bindEnterToSubmit(form);
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    void createTaskFromForm(form);
  });
}

async function createTaskFromForm(form: HTMLFormElement): Promise<void> {
  const requirement = new FormData(form).get("requirement");
  if (typeof requirement !== "string" || requirement.trim().length === 0) {
    return;
  }

  const response = await api.createTask(requirement.trim());
  navigate(`/tasks/${encodeURIComponent(response.task.id)}`);
}

async function renderTask(taskId: string): Promise<void> {
  const snapshot = await api.getSnapshot(taskId);
  const model = taskPageViewModelFromSnapshot(snapshot);
  appRoot.innerHTML = renderTaskView(model);
  bindTaskControls(taskId);
}

function bindTaskControls(taskId: string): void {
  const taskInput = appRoot.querySelector<HTMLFormElement>('[data-vela-api="task-input"]');
  bindEnterToSubmit(taskInput);
  taskInput?.addEventListener("submit", (event) => {
    event.preventDefault();
    void sendTaskMessage(taskId, taskInput);
  });

  appRoot.querySelectorAll<HTMLElement>("[data-action][data-api-endpoint]").forEach((control) => {
    control.addEventListener("click", () => {
      void invokeControl(taskId, control);
    });
  });
}

function bindEnterToSubmit(form: HTMLFormElement | null): void {
  const textarea = form?.querySelector<HTMLTextAreaElement>("textarea");
  textarea?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form?.requestSubmit();
    }
  });
}

async function sendTaskMessage(taskId: string, form: HTMLFormElement): Promise<void> {
  const message = new FormData(form).get("message");
  if (typeof message !== "string" || message.trim().length === 0) {
    return;
  }

  if (form.dataset.taskStage === "clarifying") {
    await api.submitClarification(taskId, message.trim());
  } else {
    await api.sendMessage(taskId, message.trim());
  }
  await renderTask(taskId);
}

async function invokeControl(taskId: string, control: HTMLElement): Promise<void> {
  const endpoint = control.dataset.apiEndpoint;
  if (!endpoint) {
    return;
  }

  const action = control.dataset.action;
  const permissionCard = control.closest<HTMLElement>("[data-permission-id]");
  const body =
    action === "allow-permission" || action === "deny-permission"
      ? {
          permissionId: permissionCard?.dataset.permissionId,
          decision: action === "allow-permission" ? "allow" : "deny"
        }
      : undefined;

  await api.postAction(endpoint, body);
  await renderTask(taskId);
}

function navigate(path: string): void {
  history.pushState(null, "", path);
  void renderRoute();
}

function taskIdFromPath(pathname: string): string | null {
  const match = /^\/tasks\/([^/]+)$/.exec(pathname);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}
