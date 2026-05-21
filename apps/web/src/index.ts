import { workspacePackageName } from "@vela/core";

export const webAppName = "@vela/web";

export function describeWebApp(): string {
  return `${webAppName} uses ${workspacePackageName}`;
}
