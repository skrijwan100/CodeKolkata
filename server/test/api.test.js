import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createApp } from "../src/app.js";

const origin = "http://localhost:5173";
const otherOrigin = "http://127.0.0.1:5173";
const readTool = {
  name: "get_repo",
  description: "Read a repository",
  inputSchema: {
    type: "object",
    properties: { owner: { type: "string" }, repo: { type: "string" } },
    required: ["owner", "repo"],
  },
};
const changeTool = {
  name: "create_repo",
  description: "Create a repository",
  inputSchema: {
    type: "object",
    properties: { name: { type: "string" }, private: { type: "boolean", default: false } },
    required: ["name"],
  },
};

async function startApi(t, generate) {
  const calls = [];
  const app = createApp({
    config: { frontendOrigins: new Set([origin, otherOrigin]), geminiApiKey: "test-key" },
    mcp: {
      async ping() {},
      async getTools() { return [readTool, changeTool]; },
      async callTool(name, args) {
        calls.push({ name, args });
        const text = name === "get_repo" ? "Default branch: main" : "Repository created.";
        return { content: [{ type: "text", text }] };
      },
    },
    gemini: { generate },
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  function post(path, data, requestOrigin = origin) {
    return fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: requestOrigin },
      body: JSON.stringify(data),
    });
  }
  return { base, calls, post };
}

test("health, tool listing, and browser origins", async (t) => {
  const { base, post } = await startApi(t);
  const home = await fetch(base);
  assert.deepEqual(await home.json(), { message: "The app is running" });

  const health = await fetch(base + "/api/health");
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok", mcp: "connected", geminiConfigured: true });

  const tools = await fetch(base + "/api/tools", { headers: { Origin: origin } });
  assert.equal(tools.headers.get("Access-Control-Allow-Origin"), origin);
  assert.deepEqual((await tools.json()).tools.map(({ name, requiresConfirmation }) => ({
    name, requiresConfirmation,
  })), [
    { name: "get_repo", requiresConfirmation: false },
    { name: "create_repo", requiresConfirmation: true },
  ]);

  const denied = await post("/api/chat", { message: "Hello" }, "https://untrusted.example");
  assert.equal(denied.status, 403);
});

test("chat passes conversation context, calls MCP, and returns Gemini's answer", async (t) => {
  const functionCall = { name: "get_repo", id: "read-1", args: { owner: "octocat", repo: "Hello-World" } };
  const modelCall = { role: "model", parts: [{ functionCall, thoughtSignature: "signature" }] };
  let generation = 0;
  const { post, calls } = await startApi(t, async (contents, declarations, mode) => {
    assert.equal(mode, "AUTO");
    assert.equal(declarations[0].parametersJsonSchema.additionalProperties, false);
    assert.deepEqual(contents.slice(0, 3), [
      { role: "user", parts: [{ text: "Tell me about octocat/Hello-World." }] },
      { role: "model", parts: [{ text: "What would you like to know?" }] },
      { role: "user", parts: [{ text: "What is the default branch?" }] },
    ]);
    if (generation++ === 0) return modelCall;

    assert.equal(contents[3], modelCall);
    assert.deepEqual(contents[4].parts[0].functionResponse, {
      name: "get_repo",
      id: "read-1",
      response: { output: "Default branch: main" },
    });
    return { role: "model", parts: [{ thought: true, text: "Internal thought" }, { text: "The branch is main." }] };
  });

  const response = await post("/api/chat", {
    message: "What is the default branch?",
    history: [
      { role: "assistant", text: "Hello!" },
      { role: "user", text: "Tell me about octocat/Hello-World." },
      { role: "assistant", text: "What would you like to know?" },
    ],
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: "completed",
    reply: "The branch is main.",
    toolCalls: [{ name: "get_repo", ok: true }],
  });
  assert.deepEqual(calls, [{ name: "get_repo", args: functionCall.args }]);
});

test("a change executes only once with the arguments shown in its confirmation", async (t) => {
  const { post, calls } = await startApi(t, async () => ({
    role: "model",
    parts: [{ functionCall: { name: "create_repo", args: { name: "test-repo" } } }],
  }));

  const response = await post("/api/chat", { message: "Create test-repo." });
  assert.equal(response.status, 200);
  const proposal = await response.json();
  assert.equal(proposal.status, "confirmation_required");
  assert.equal(proposal.confirmation.tool, "create_repo");
  assert.deepEqual(proposal.confirmation.arguments, { name: "test-repo", private: false });
  assert.deepEqual(calls, []);

  const body = { confirmationId: proposal.confirmation.id, arguments: { name: "different-repo" } };
  assert.equal((await post("/api/chat/confirm", body, otherOrigin)).status, 404);
  const results = await Promise.all([
    post("/api/chat/confirm", body),
    post("/api/chat/confirm", body),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 404]);
  assert.deepEqual(await results.find((result) => result.ok).json(), {
    status: "completed",
    reply: "Repository created.",
    toolCalls: [{ name: "create_repo", ok: true }],
  });
  assert.deepEqual(calls, [{ name: "create_repo", args: proposal.confirmation.arguments }]);
});

test("rejects invalid inputs and sends validation failures back to Gemini without calling MCP", async (t) => {
  const { base, post, calls } = await startApi(t, async (contents) => {
    if (contents.length === 1) {
      return { role: "model", parts: [{ functionCall: { name: "create_repo", args: { name: 123 } } }] };
    }
    assert.ok(contents.at(-1).parts[0].functionResponse.response.error);
    return { role: "model", parts: [{ text: "What repository name should I use?" }] };
  });

  const missingMessage = await post("/api/chat", { message: "  " });
  assert.equal(missingMessage.status, 400);
  assert.equal((await missingMessage.json()).error.code, "INVALID_MESSAGE");
  const invalidHistory = await post("/api/chat", { message: "Hello", history: [{ role: "system", text: "Hi" }] });
  assert.equal(invalidHistory.status, 400);
  assert.equal((await invalidHistory.json()).error.code, "INVALID_HISTORY");
  const malformed = await fetch(base + "/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{",
  });
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).error.code, "INVALID_JSON");
  const response = await post("/api/chat", { message: "Create a repository." });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).toolCalls, [{ name: "create_repo", ok: false }]);
  assert.deepEqual(calls, []);
});
