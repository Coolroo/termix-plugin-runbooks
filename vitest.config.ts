import { fileURLToPath } from "node:url";
import { pluginVitestConfig } from "@termix-ssh/plugin-sdk/vitest-preset";

const config = pluginVitestConfig(import.meta.url);

// tests/setup.ts after the SDK's: a console.error or console.warn a test
// did not expect fails it (T-048).
const setup = fileURLToPath(new URL("./tests/setup.ts", import.meta.url));
for (const project of config.test.projects) {
  project.test.setupFiles.push(setup);
}

export default config;
