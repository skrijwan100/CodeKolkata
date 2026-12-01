import { createHash, randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { Router } from "express";
import { HttpError } from "../http-error.js";

const secret = () => randomBytes(32).toString("base64url");
const digest = value => createHash("sha256").update(value).digest("base64url");
const scopes = ["repo", "delete_repo"];
const sessionLifetime = 7 * 24 * 60 * 60_000;

function readCookie(req, name) {
  const entry = (req.get("cookie") || "").split(";").map(item => item.trim())
    .find(item => item.startsWith(name + "="));
  const value = entry?.slice(name.length + 1);
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

function seal(token, key, owner) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(owner));
  const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map(part => part.toString("base64")).join(".");
}

export function openToken(account, key) {
  const [iv, tag, data] = account.credential.split(".").map(part => Buffer.from(part, "base64"));
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.from(account._id));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function createAuth({ config, db, githubFetch = fetch }) {
  const router = Router();
  const secure = config.appOrigin.startsWith("https://");
  const options = { httpOnly: true, secure, sameSite: "lax", path: "/" };
  const prefix = secure ? "__Host-nova_" : "nova_";
  const sessionName = prefix + "session";
  const stateName = prefix + "login";
  const callback = config.appOrigin + "/api/auth/github/callback";
  const accounts = db.collection("accounts");
  const sessions = db.collection("sessions");
  const states = db.collection("oauthStates");

  async function sessionAccount(req) {
    const raw = readCookie(req, sessionName);
    if (!raw) return null;
    const session = await sessions.findOne({ _id: digest(raw), expiresAt: { $gt: new Date() } });
    if (!session) return null;
    return accounts.findOne({ _id: session.owner, generation: session.generation, credential: { $type: "string" }, $or: [{ tokenExpiresAt: null }, { tokenExpiresAt: { $gt: new Date() } }] });
  }

  async function endSession(req) {
    const raw = readCookie(req, sessionName);
    if (raw) await sessions.deleteOne({ _id: digest(raw) });
  }

  router.get("/session", async (req, res) => {
    const account = await sessionAccount(req);
    res.json({ user: account ? { id: account._id, login: account.login } : null,
      loginUrl: config.appOrigin + "/api/auth/github" });
  });

  router.get("/github", async (req, res) => {
    const state = secret();
    const browser = secret();
    const verifier = secret();
    const maxAge = 10 * 60_000;
    await states.insertOne({ _id: digest(state), browser: digest(browser), verifier, expiresAt: new Date(Date.now() + maxAge) });
    res.cookie(stateName, browser, { ...options, maxAge });
    const query = new URLSearchParams({
      client_id: config.githubClientId, redirect_uri: callback, scope: scopes.join(" "),
      state, code_challenge: digest(verifier), code_challenge_method: "S256",
    });
    res.redirect("https://github.com/login/oauth/authorize?" + query);
  });

  router.get("/github/callback", async (req, res) => {
    const { state, code, error } = req.query;
    const browser = readCookie(req, stateName);
    res.clearCookie(stateName, options);
    const failed = reason => res.redirect(config.appOrigin + "/?auth=" + reason);
    if (!browser || typeof state !== "string" || state.length !== 43) return failed("expired");
    const attempt = await states.findOneAndDelete({ _id: digest(state), browser: digest(browser), expiresAt: { $gt: new Date() } });
    if (!attempt) return failed("expired");
    if (error === "access_denied") return failed("denied");
    if (typeof code !== "string" || !code || code.length > 512) return failed("expired");

    let grant, profile;
    try {
      const response = await githubFetch("https://github.com/login/oauth/access_token", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: config.githubClientId, client_secret: config.githubClientSecret,
          redirect_uri: callback, code, code_verifier: attempt.verifier }),
      });
      if (!response.ok) return failed("unavailable");
      grant = await response.json();
      if (!grant.access_token) return failed("expired");
      const granted = (grant.scope || "").split(/[,\s]+/);
      if (!scopes.every(scope => granted.includes(scope))) return failed("permissions");
      const identity = await githubFetch("https://api.github.com/user", {
        redirect: "error", signal: AbortSignal.timeout(10_000),
        headers: { Accept: "application/vnd.github+json", Authorization: "Bearer " + grant.access_token },
      });
      if (!identity.ok) return failed("unavailable");
      profile = await identity.json();
      if (!Number.isSafeInteger(profile.id) || profile.id <= 0 || !profile.login) return failed("unavailable");
    } catch { return failed("unavailable"); }

    const owner = String(profile.id);
    const tokenExpiresAt = grant.expires_in ? new Date(Date.now() + grant.expires_in * 1000) : null;
    const account = await accounts.findOneAndUpdate({ _id: owner }, { $setOnInsert: { generation: 1 }, $set: { login: profile.login,
      credential: seal(grant.access_token, config.encryptionKey, owner), tokenExpiresAt } }, { upsert: true, returnDocument: "after" });
    await endSession(req);
    const raw = secret();
    const maxAge = Math.min(sessionLifetime, tokenExpiresAt ? tokenExpiresAt.getTime() - Date.now() : sessionLifetime);
    await sessions.insertOne({ _id: digest(raw), owner, generation: account.generation, expiresAt: new Date(Date.now() + maxAge) });
    res.cookie(sessionName, raw, { ...options, maxAge });
    res.redirect(config.appOrigin + "/");
  });

  router.post("/logout", requireAccount, async (req, res) => {
    await endSession(req);
    res.clearCookie(sessionName, options);
    res.json({ ok: true });
  });

  async function requireAccount(req, res, next) {
    const account = await sessionAccount(req);
    if (!account) throw new HttpError(401, "SIGN_IN_REQUIRED", "Sign in with GitHub to continue.");
    if (req.get("X-Workspace-Account") !== account._id) {
      throw new HttpError(409, "ACCOUNT_CHANGED", "Your signed-in account changed. Reload your workspace.");
    }
    req.account = account;
    next();
  }
  return { router, requireAccount };
}
