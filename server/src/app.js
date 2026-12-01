import express from "express";
import { join } from "node:path";
import { HttpError } from "./http-error.js";
import { createApiRouter } from "./routes/api.js";
import { createAuth } from "./routes/auth.js";

export function createApp(deps) {
  const { config } = deps;
  const auth = createAuth(deps);
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY", "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
    next();
  });
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if ((req.get("Origin") && req.get("Origin") !== config.appOrigin) ||
        (req.method === "POST" && req.get("Origin") !== config.appOrigin)) {
      throw new HttpError(403, "ORIGIN_DENIED", "Open Nova at its configured website address.");
    }
    if (req.method === "POST" && !req.is("application/json")) {
      throw new HttpError(415, "JSON_REQUIRED", "Send JSON with Content-Type application/json.");
    }
    next();
  });
  app.use("/api/auth", express.json({ limit: "4kb" }), auth.router);
  app.use("/api", auth.requireAccount, express.json({ limit: "256kb" }), createApiRouter(deps));
  if (config.production) {
    app.use(express.static(config.frontendDir));
    app.get("/", (req, res) => res.sendFile(join(config.frontendDir, "index.html")));
  } else {
    app.get("/", (req, res) => res.json({ message: "The app is running" }));
  }
  app.use((req, res) => res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found." } }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    let failure = error;
    if (error.type === "entity.parse.failed") failure = new HttpError(400, "INVALID_JSON", "Send a valid JSON body.");
    else if (error.type === "entity.too.large") failure = new HttpError(413, "BODY_TOO_LARGE", "The request is too large.");
    else if (!(error instanceof HttpError)) {
      console.error("Request failed", req.method, error.name);
      failure = new HttpError(500, "INTERNAL_ERROR", "An unexpected backend error occurred.");
    }
    res.status(failure.status).json({ error: { code: failure.code, message: failure.message } });
  });
  return app;
}
