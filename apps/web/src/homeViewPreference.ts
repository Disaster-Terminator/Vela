export type TaskView = "active" | "archived";

export type TaskViewStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export const homeTaskViewStorageKey = "vela.home.taskView";

export function taskViewFromSearchParams(searchParams: URLSearchParams, storage?: TaskViewStorage | null): TaskView {
  const queryView = parseTaskView(searchParams.get("view"));
  if (queryView) {
    return queryView;
  }
  return readRememberedTaskView(storage);
}

export function readRememberedTaskView(storage?: TaskViewStorage | null): TaskView {
  return parseTaskView(storage?.getItem(homeTaskViewStorageKey) ?? null) ?? "active";
}

export function rememberTaskView(view: TaskView, storage?: TaskViewStorage | null): void {
  storage?.setItem(homeTaskViewStorageKey, view);
}

function parseTaskView(value: string | null): TaskView | null {
  return value === "active" || value === "archived" ? value : null;
}
