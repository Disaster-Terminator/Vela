export type SearchableTaskListItem = {
  id: string;
  title: string;
  stage: string;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string | null;
  branch?: string | null;
  environmentLabel?: string | null;
};

export function taskSearchFromSearchParams(searchParams: URLSearchParams): string {
  return (searchParams.get("search") ?? "").trim();
}

export function buildTaskListSearchPath(view: "active" | "archived", search?: string): string {
  const normalizedSearch = normalizeTaskSearch(search);
  const query = [`view=${encodeURIComponent(view)}`];
  if (normalizedSearch) {
    query.push(`search=${encodeURIComponent(normalizedSearch)}`);
  }
  return `/api/tasks?${query.join("&")}`;
}

export function filterTasksByKeyword<T extends SearchableTaskListItem>(tasks: T[], search?: string): T[] {
  const tokens = searchTokens(search);
  if (tokens.length === 0) {
    return tasks;
  }

  return tasks.filter((task) => {
    const haystack = searchableTaskText(task);
    return tokens.every((token) => haystack.includes(token));
  });
}

export function normalizeTaskSearch(search?: string | null): string {
  return (search ?? "").trim().replace(/\s+/g, " ");
}

function searchTokens(search?: string): string[] {
  const normalized = normalizeTaskSearch(search).toLowerCase();
  return normalized ? normalized.split(" ") : [];
}

function searchableTaskText(task: SearchableTaskListItem): string {
  return [
    task.title,
    task.id,
    task.branch ?? "",
    task.environmentLabel ?? ""
  ]
    .join(" ")
    .toLowerCase();
}
