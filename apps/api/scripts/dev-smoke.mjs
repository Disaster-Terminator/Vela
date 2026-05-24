import { startApiServer } from "../dist/server.js";

const { app, host, port } = await startApiServer({
  env: {
    ...process.env,
    VELA_DATABASE_PATH: ":memory:",
    VELA_API_HOST: "127.0.0.1",
    VELA_API_PORT: "0",
    VELA_CLARIFICATION_GATE: "0"
  }
});

try {
  const response = await fetch(`http://${host}:${port}/api/tasks?view=active`);
  if (!response.ok) {
    throw new Error(`GET /api/tasks?view=active failed with ${response.status}`);
  }

  const body = await response.json();
  if (!body || !Array.isArray(body.tasks)) {
    throw new Error("GET /api/tasks?view=active did not return a task list");
  }

  console.log(`Vela API dev smoke passed on http://${host}:${port}`);
} finally {
  await app.close();
}
