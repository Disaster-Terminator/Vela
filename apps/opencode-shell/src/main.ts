const app = document.querySelector<HTMLDivElement>("#app");

if (!app) {
  throw new Error("Missing #app root");
}

app.dataset.velaOpencodeShell = "pending-vendor";
app.textContent = "Vela OpenCode Shell vendor baseline pending.";
