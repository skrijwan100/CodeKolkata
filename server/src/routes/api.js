import { randomUUID } from "node:crypto";
import { Router } from "express";
import { HttpError } from "../http-error.js";
import { createChatService } from "../services/chat.js";
import { withMcp } from "../services/mcp.js";
import { openToken } from "./auth.js";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const validId = id => typeof id === "string" && uuid.test(id);
const missing = () => new HttpError(404, "NOT_FOUND", "This conversation is unavailable.");
const stale = () => new HttpError(409, "CHAT_CHANGED", "This conversation changed. Reopen it before sending another message.");
const noAction = () => new HttpError(404, "CONFIRMATION_NOT_FOUND", "This confirmation is unavailable or expired.");

function serialize(doc) {
  return { id: doc._id, title: doc.title, revision: doc.revision, messages: doc.messages,
    proposal: doc.proposal && doc.proposal.expiresAt > new Date() ? doc.proposal : null };
}
function replyMessage(reply, toolCalls = [], id = randomUUID()) {
  return { id, role: "assistant", text: reply.slice(0, 32_000), toolCalls };
}

export function createApiRouter({ config, db, gemini, runMcp = withMcp }) {
  const router = Router();
  const threads = db.collection("conversations");
  const accounts = db.collection("accounts");
  async function run(account, callback) {
    try {
      return await runMcp(openToken(account, config.encryptionKey), mcp => callback(createChatService({ mcp, gemini })));
    } catch (error) {
      if (error.code === "GITHUB_RECONNECT") {
        await accounts.updateOne({ _id: account._id, credential: account.credential }, { $unset: { credential: "" }, $inc: { generation: 1 } });
      }
      throw error;
    }
  }
  async function limitChat(owner) {
    const minute = Math.floor(Date.now() / 60_000);
    const accepted = await accounts.updateOne({ _id: owner, $or: [{ minute: { $ne: minute } }, { turns: { $lt: 30 } }] }, [
      { $set: { minute, turns: { $cond: [{ $eq: ["$minute", minute] }, { $add: ["$turns", 1] }, 1] } } },
    ]);
    if (!accepted.matchedCount) throw new HttpError(429, "CHAT_RATE_LIMIT", "Please wait a minute before sending more requests.");
  }

  router.get("/health", async (req, res) => {
    await db.command({ ping: 1 });
    res.json({ status: "ok", database: "connected", geminiConfigured: Boolean(config.geminiApiKey) });
  });
  router.get("/tools", async (req, res) => {
    res.json({ tools: await run(req.account, chat => chat.listTools()) });
  });

  router.get("/conversations", async (req, res) => {
    const filter = { owner: req.account._id };
    if (req.query.before !== undefined) {
      const [stamp, id] = String(req.query.before).split("_");
      const date = new Date(Number(stamp));
      if (!validId(id) || !Number.isFinite(date.getTime())) throw new HttpError(400, "INVALID_CURSOR", "Invalid conversation cursor.");
      filter.$or = [{ updatedAt: { $lt: date } }, { updatedAt: date, _id: { $lt: id } }];
    }
    const rows = await threads.find(filter, { projection: { title: 1, updatedAt: 1 } })
      .sort({ updatedAt: -1, _id: -1 }).limit(51).toArray();
    const page = rows.slice(0, 50);
    const last = page.at(-1);
    res.json({ threads: page.map(({ _id, title }) => ({ id: _id, title })),
      next: rows.length > 50 ? last.updatedAt.getTime() + "_" + last._id : null });
  });
  router.get("/conversations/:id", async (req, res) => {
    const doc = await threads.findOne({ _id: req.params.id, owner: req.account._id });
    if (!doc) throw missing();
    res.json({ thread: serialize(doc) });
  });

  router.post("/chat", async (req, res) => {
    const { threadId, messageId, message, revision, label, history } = req.body ?? {};
    if (typeof message !== "string" || !message.trim() || message.length > 8000) {
      throw new HttpError(400, "INVALID_MESSAGE", "Enter a message of up to 8000 characters.");
    }
    if (history !== undefined) throw new HttpError(400, "INVALID_HISTORY", "Conversation history is loaded from your account.");
    if (!validId(threadId) || !validId(messageId) || !Number.isSafeInteger(revision) || revision < 0 ||
      (label !== undefined && (typeof label !== "string" || label.length > 200))) {
      throw new HttpError(400, "INVALID_TURN", "Send valid conversation and message identifiers and revision.");
    }
    const owner = req.account._id;
    const filter = { _id: threadId, owner };
    const current = await threads.findOne(filter);
    if (current?.messages.some(entry => entry.id === messageId)) return res.json({ thread: serialize(current) });
    if ((current?.revision ?? 0) !== revision) throw stale();
    if (current?.proposal?.expiresAt > new Date() || current?.executingUntil > new Date()) throw stale();
    if (current?.messages.length >= 120) throw new HttpError(409, "CHAT_FULL", "Start a new chat to continue.");
    await limitChat(owner);
    const context = (current?.messages ?? []).slice(-20).map(({ role, text }) => ({ role, text: text.slice(0, 8000) }));
    const result = await run(req.account, chat => chat.chat(message.trim(), context, AbortSignal.timeout(90_000)));
    const additions = [{ id: messageId, role: "user", text: message.trim(), ...(label && { label }) }];
    const proposal = result.confirmation ?? null;
    if (proposal) proposal.expiresAt = new Date(proposal.expiresAt);
    else additions.push(replyMessage(result.reply, result.toolCalls));
    const updatedAt = new Date();
    let doc;
    if (current) {
      doc = await threads.findOneAndUpdate({ ...filter, revision }, {
        $set: { proposal, updatedAt }, $inc: { revision: 1 }, $push: { messages: { $each: additions } },
      }, { returnDocument: "after" });
    } else {
      doc = { ...filter, title: (label || message.trim()).split("\n")[0].slice(0, 100), updatedAt, revision: 1, messages: additions, proposal };
      try { await threads.insertOne(doc); }
      catch (error) { if (error.code !== 11000) throw error; doc = null; }
    }
    if (!doc) {
      doc = await threads.findOne({ ...filter, "messages.id": messageId });
      if (!doc) throw stale();
    }
    res.json({ thread: serialize(doc) });
  });

  for (const operation of ["confirm", "cancel"]) {
    router.post("/chat/" + operation, async (req, res) => {
      const { threadId, confirmationId } = req.body ?? {};
      if (!validId(threadId) || !validId(confirmationId)) throw noAction();
      const filter = { _id: threadId, owner: req.account._id };
      const applying = operation === "confirm";
      const now = new Date();
      const message = replyMessage(applying
        ? "GitHub change submitted. If the result is unavailable, check GitHub before retrying."
        : "GitHub change canceled.");
      // Claim and record the action atomically before any external side effect.
      const previous = await threads.findOneAndUpdate({ ...filter, "proposal.id": confirmationId,
        ...(applying && { "proposal.expiresAt": { $gt: now } }) }, {
        $set: { proposal: null, updatedAt: now, executingUntil: applying ? new Date(Date.now() + 35_000) : null },
        $inc: { revision: 1 }, $push: { messages: message },
      });
      if (!previous) throw noAction();
      if (applying) {
        const { tool, arguments: args } = previous.proposal;
        let result;
        try {
          result = await run(req.account, chat => chat.confirm(tool, args, AbortSignal.timeout(30_000)));
        } catch {
          result = { reply: "Could not verify the GitHub change. Check GitHub before trying again.", toolCalls: [{ name: tool, ok: false }] };
        }
        await threads.updateOne({ ...filter, "messages.id": message.id }, {
          $set: { "messages.$": replyMessage(result.reply, result.toolCalls, message.id), executingUntil: null, updatedAt: new Date() },
          $inc: { revision: 1 },
        });
      }
      res.json({ thread: serialize(await threads.findOne(filter)) });
    });
  }
  return router;
}
