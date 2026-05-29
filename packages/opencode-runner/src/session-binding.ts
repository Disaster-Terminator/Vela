export type OpenCodeSessionRef = {
  provider: string;
  rawId: string;
  serverUrl?: string;
};

export type OpenCodeExecutionSession = {
  id: string;
  title?: string;
};

export type OpenCodeExecutionSessionResolution = {
  session: OpenCodeExecutionSession;
  primarySessionRef: OpenCodeSessionRef;
  source: "bound_primary" | "created_from_pending";
};

export type ResolveOpenCodeExecutionSessionInput = {
  primarySessionRef: OpenCodeSessionRef;
  serverUrl: string;
  createSession: () => Promise<OpenCodeExecutionSession>;
};

export function isPendingOpenCodeSessionRef(ref: OpenCodeSessionRef): boolean {
  return ref.rawId.startsWith("pending-") || ref.rawId.startsWith("placeholder-");
}

export async function resolveOpenCodeExecutionSession(
  input: ResolveOpenCodeExecutionSessionInput
): Promise<OpenCodeExecutionSessionResolution> {
  if (!isPendingOpenCodeSessionRef(input.primarySessionRef)) {
    return {
      session: { id: input.primarySessionRef.rawId },
      primarySessionRef: input.primarySessionRef,
      source: "bound_primary"
    };
  }

  const session = await input.createSession();
  return {
    session,
    primarySessionRef: {
      provider: "opencode",
      rawId: session.id,
      serverUrl: input.primarySessionRef.serverUrl ?? input.serverUrl
    },
    source: "created_from_pending"
  };
}
