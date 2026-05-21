import { workspacePackageName } from "@vela/core";

export const apiAppName = "@vela/api";

export function describeApiApp(): string {
  return `${apiAppName} uses ${workspacePackageName}`;
}
