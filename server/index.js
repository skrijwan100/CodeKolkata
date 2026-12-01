import { once } from "node:events";
import { access } from "node:fs/promises";
import { join } from "node:path";
import connectDB from "./db/db.js";
import { createApp } from "./src/app.js";
import { loadConfig } from "./src/config.js";
import { createGeminiClient } from "./src/services/gemini.js";

let connection;
let config;
try {
  config = loadConfig();
  if (config.production) await access(join(config.frontendDir, "index.html"));
  connection = await connectDB(config.mongoUri);
  const app = createApp({ config, db: connection.db, gemini: createGeminiClient(config) });
  const server = app.listen(config.port, config.host);
  await once(server, "listening");
  console.log(`Nova listening on ${config.host}:${config.port}`);
  let closing = false;
  async function shutdown() {
    if (closing) return;
    closing = true;
    await new Promise(resolve => server.close(resolve));
    await connection.close();
  }
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
} catch (error) {
  // Connection and driver errors may contain credentials.
  const reason = config ? "Check MongoDB connectivity, the frontend build and listener settings." : error.message;
  console.error("Startup failed.", reason);
  await connection?.close();
  process.exitCode = 1;
}
