import { Router } from "express";
import { HttpError } from "../http-error.js";
import { createChatService } from "../services/chat.js";

const maxMessageLength = 8_000;
const maxHistoryEntries = 20;
const confirmationIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function validateText(value) {
  return typeof value === "string" && value.length <= maxMessageLength && value.trim().length > 0;
}

function requireJson(req, res, next) {
  if (!req.is("application/json")) {
    return next(new HttpError(415, "JSON_REQUIRED", "Send the request with Content-Type application/json."));
  }
  next();
}

export function createApiRouter({ config, mcp, gemini }) {
  const router = Router();
  const chat = createChatService({ mcp, gemini });

  router.get("/health", async (req, res) => {
    const geminiConfigured = Boolean(config.geminiApiKey);
    try {
      await mcp.ping();
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      return res.status(503).json({ status: "degraded", mcp: "unavailable", geminiConfigured });
    }
    res.status(geminiConfigured ? 200 : 503).json({
      status: geminiConfigured ? "ok" : "degraded",
      mcp: "connected",
      geminiConfigured,
    });
  });

  router.get("/tools", async (req, res) => {
    res.json({ tools: await chat.listTools() });
  });

  router.post("/chat", requireJson, async (req, res) => {
    const { message, history = [] } = req.body ?? {};
    if (!validateText(message)) {
      throw new HttpError(400, "INVALID_MESSAGE", "message must be a non-empty string of up to 8000 characters.");
    }
    if (!Array.isArray(history) || history.length > maxHistoryEntries || history.some((entry) =>
      !["user", "assistant"].includes(entry?.role) || !validateText(entry.text)
    )) {
      throw new HttpError(400, "INVALID_HISTORY", "history must contain up to 20 user or assistant entries with non-empty text of up to 8000 characters.");
    }

    const result = await chat.chat(message.trim(), history, req.get("Origin"), AbortSignal.timeout(90_000));
    res.json(result);
  });

  router.post("/chat/confirm", requireJson, async (req, res) => {
    const { confirmationId } = req.body ?? {};
    if (typeof confirmationId !== "string" || !confirmationIdPattern.test(confirmationId)) {
      throw new HttpError(400, "INVALID_CONFIRMATION", "Send a valid confirmationId.");
    }
    res.json(await chat.confirm(confirmationId, req.get("Origin"), AbortSignal.timeout(30_000)));
  });

  return router;
}
