import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

export function loadConfig() {
  dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)), quiet: true });
  function required(name) {
    const value = process.env[name]?.trim();
    if (!value) throw new Error(`Set ${name} in server/.env or the server environment.`);
    return value;
  }
  const production = process.env.NODE_ENV === "production";
  const url = new URL(required("APP_ORIGIN"));
  if (!["http:", "https:"].includes(url.protocol) || url.href !== url.origin + "/" ||
      (url.protocol === "http:" && (production || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) {
    throw new Error("APP_ORIGIN must be an HTTPS origin or a local development HTTP origin.");
  }
  const encryptionKey = Buffer.from(required("TOKEN_ENCRYPTION_KEY"), "base64");
  if (encryptionKey.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must encode 32 random bytes in base64.");
  const port = Number(process.env.PORT || 5000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT.");
  const geminiModel = process.env.GEMINI_MODEL?.trim() || "gemini-3.1-flash-lite";
  if (!/^[a-zA-Z0-9._-]+$/.test(geminiModel)) throw new Error("Invalid GEMINI_MODEL.");
  return {
    port, production, host: process.env.HOST || "127.0.0.1", appOrigin: url.origin,
    mongoUri: required("MONGODB_URI"), githubClientId: required("GITHUB_CLIENT_ID"),
    githubClientSecret: required("GITHUB_CLIENT_SECRET"), encryptionKey,
    geminiApiKey: required("GEMINI_API_KEY"), geminiModel,
    frontendDir: fileURLToPath(new URL("../../chat-interface/dist/", import.meta.url)),
  };
}
