import cors from "cors";
import express from "express";
import { HttpError } from "./http-error.js";
import { createApiRouter } from "./routes/api.js";

export function createApp({ config, mcp, gemini }) {
  const app = express();
  app.disable("x-powered-by");

  app.use((req, res, next) => {
    const origin = req.get("Origin");
    res.vary("Origin");
    if (origin && !config.frontendOrigins.has(origin)) {
      return next(new HttpError(403, "ORIGIN_DENIED", "This frontend origin is not allowed."));
    }
    next();
  });
  app.use(cors({
    origin: [...config.frontendOrigins],
    methods: ["GET", "POST"],
    allowedHeaders: ["Content-Type"],
  }));

  app.get("/", (req, res) => res.json({ message: "The app is running" }));
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  }, express.json({ limit: "256kb" }), createApiRouter({ config, mcp, gemini }));

  app.use((req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found." } });
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);

    let failure = error;
    if (error.type === "entity.parse.failed") {
      failure = new HttpError(400, "INVALID_JSON", "The request body must contain valid JSON.");
    } else if (error.type === "entity.too.large") {
      failure = new HttpError(413, "BODY_TOO_LARGE", "The request body exceeds 256 KB.");
    } else if (!(error instanceof HttpError)) {
      if ([400, 415].includes(error.status)) {
        failure = new HttpError(error.status, "INVALID_BODY", "Could not read the JSON request body.");
      } else {
        console.error(error.stack);
        failure = new HttpError(500, "INTERNAL_ERROR", "An unexpected backend error occurred.");
      }
    }
    res.status(failure.status).json({ error: { code: failure.code, message: failure.message } });
  });

  return app;
}
