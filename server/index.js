
import { once } from "node:events";
import { createApp } from "./src/app.js";
import { loadConfig } from "./src/config.js";
import { createGeminiClient } from "./src/services/gemini.js";
import { createMcpClient } from "./src/services/mcp.js";

const config = loadConfig();
const mcp = createMcpClient(config);
const gemini = createGeminiClient(config);
const app = createApp({ config, mcp, gemini });
const server = app.listen(config.port, "127.0.0.1");

try {
  await once(server, "listening");
  console.log(`Backend listening at http://127.0.0.1:${config.port}`);
} catch (error) {
  console.error("Could not start the backend", error.code);
  process.exitCode = 1;
}

if (server.listening) {
  mcp.getTools().then(
    (tools) => console.log(`Connected to GitHub MCP and discovered ${tools.length} tools`),
    (error) => console.warn(error.message),
  );

  let shuttingDown = false;
  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    await new Promise((resolve) => server.close(resolve));
    await mcp.close();
  }

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
