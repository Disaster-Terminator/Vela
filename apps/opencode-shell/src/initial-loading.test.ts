import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const indexHtml = readFileSync(join(here, "../index.html"), "utf8");

describe("OpenCode shell initial document", () => {
  it("renders a static loading fallback before the Solid app hydrates", () => {
    expect(indexHtml).toContain('data-opencode-initial-loading="true"');
    expect(indexHtml).toContain("Opening OpenCode");
    expect(indexHtml).toContain("#0f0f10");
    expect(indexHtml).not.toContain('<div id="root" class="flex flex-col h-dvh p-px"></div>');
  });
});
