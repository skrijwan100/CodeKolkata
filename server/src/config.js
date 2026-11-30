import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const defaultOrigins = "http://localhost:5173,http://127.0.0.1:5173";

export function loadConfig() {
  dotenv.config({
    path: fileURLToPath(new URL("../.env", import.meta.url)),
    quiet: true,
  });

  const port = Number(process.env.PORT || 5000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer from 1 to 65535");
  }

  const geminiModel = process.env.GEMINI_MODEL?.trim() || "gemini-3.1-flash-lite";
  if (!/^[a-zA-Z0-9._-]+$/.test(geminiModel)) {
    throw new Error("GEMINI_MODEL must be a model ID such as gemini-3.1-flash-lite");
  }

  const frontendOrigins = new Set(
    (process.env.FRONTEND_ORIGINS || defaultOrigins).split(",").map((origin) => {
      const url = new URL(origin.trim());
      if (!["http:", "https:"].includes(url.protocol) || url.href !== `${url.origin}/`) {
        throw new Error("FRONTEND_ORIGINS must contain comma-separated HTTP(S) origins");
      }
      return url.origin;
    }),
  );

  return {
    port,
    frontendOrigins,
    geminiModel,
    geminiApiKey: process.env.GEMINI_API_KEY?.trim(),
    githubToken: process.env.GITHUB_TOKEN?.trim(),
    mcpDirectory: fileURLToPath(new URL("../../github-mcp-server/", import.meta.url)),
  };
}
