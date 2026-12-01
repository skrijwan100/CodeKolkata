import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import connectDB from "../db/db.js";
import { createApp } from "../src/app.js";
import { withMcp } from "../src/services/mcp.js";
import { createGithubClient } from "../../github-mcp-server/src/config/github.js";

const origin = "http://127.0.0.1:5173";
const tokenFor = name => "fixture-" + name;
const identities = { alice: 17, bob: 28 };
const cookie = (response, name) => response.headers.getSetCookie().find(line => line.startsWith(name + "="))?.split(";")[0];

test("GitHub sign-in, account isolation and durable chat through the HTTP API", async t => {
  const databaseName = "nova_test_" + randomUUID().replaceAll("-", "");
  const connection = await connectDB(process.env.TEST_MONGODB_URI || "mongodb://127.0.0.1:27017", { dbName: databaseName });
  t.after(async () => {
    try {
      assert.equal(connection.db.databaseName, databaseName);
      await connection.db.dropDatabase();
    } finally { await connection.close(); }
  });
  const db = connection.db;
  const config = { appOrigin: origin, githubClientId: "app", githubClientSecret: "test-secret",
    encryptionKey: randomBytes(32), geminiApiKey: "test" };
  const challenges = new Map();
  const calls = [];
  let revoked = false;
  const deps = {
    config, db,
    async githubFetch(url, options) {
      if (url.endsWith("access_token")) {
        const { code, code_verifier, redirect_uri } = JSON.parse(options.body);
        assert.equal(createHash("sha256").update(code_verifier).digest("base64url"), challenges.get(code));
        assert.equal(redirect_uri, origin + "/api/auth/github/callback");
        return Response.json({ access_token: tokenFor(code), scope: code === "partial" ? "repo" : "repo,delete_repo" });
      }
      assert.equal(url, "https://api.github.com/user");
      const login = options.headers.Authorization.slice("Bearer fixture-".length);
      return Response.json({ id: identities[login], login });
    },
    runMcp(token, run) {
      const client = createGithubClient(token, async (url, options) => {
        const auth = new Headers(options.headers).get("authorization");
        const body = options.body ? JSON.parse(options.body) : {};
        calls.push({ token: auth.split(" ")[1], url, name: body.name });
        if (revoked) return Response.json({ message: "Bad credentials" }, { status: 401 });
        return Response.json({ default_branch: "main", full_name: "alice/sample", name: "sample", owner: { login: "alice" },
          created_at: "2026-01-01", pushed_at: "2026-01-02", html_url: "https://github.com/alice/sample" });
      });
      return withMcp(token, run, client);
    },
    gemini: { async generate(contents, declarations, mode) {
      const latest = contents.at(-1).parts[0];
      assert.equal(mode, "AUTO");
      assert.equal(declarations[0].parametersJsonSchema.additionalProperties, false);
      assert.ok(declarations.find(tool => tool.name === "create_pr"));
      const response = parts => ({ role: "model", parts });
      if (latest.functionResponse) {
        if (latest.functionResponse.name === "create_repo") {
          assert.ok(latest.functionResponse.response.error);
          return response([{ text: "Enter a repository name." }]);
        }
        assert.equal(contents.at(-2).parts[0].thoughtSignature, "signature");
        assert.equal(latest.functionResponse.name, "get_repo");
        assert.match(latest.functionResponse.response.output, /main/);
        return response([{ text: "The branch is main." }]);
      }
      if (latest.text === "read") return response([{ functionCall: { name: "get_repo", args: { owner: "alice", repo: "sample" } }, thoughtSignature: "signature" }]);
      if (latest.text === "invalid") {
        if (contents.length === 1) return response([{ functionCall: { name: "create_repo", args: { name: 123 } } }]);
      }
      if (latest.text === "create") return response([{ functionCall: { name: "create_repo", args: { name: "sample" } } }]);
      if (latest.text === "continue") assert.deepEqual(contents.slice(0, 2).map(c => c.parts[0].text), ["read", "The branch is main."]);
      return response([{ text: "Done." }]);
    } },
  };
  const servers = [];
  t.after(async () => Promise.all(servers.map(server => new Promise(resolve => server.close(resolve)))));
  async function boot() {
    const server = createApp(deps).listen(0, "127.0.0.1");
    servers.push(server);
    await once(server, "listening");
    return "http://127.0.0.1:" + server.address().port + "/api";
  }
  let base = await boot();
  const get = (path, user) => fetch(base + path, { headers: user?.headers, redirect: "manual" });
  const post = (path, body, user, site = origin) => fetch(base + path, { method: "POST",
    headers: { ...user?.headers, "Content-Type": "application/json", Origin: site }, body: JSON.stringify(body) });
  async function authorize(name, outcome) {
    const start = await get("/auth/github");
    const url = new URL(start.headers.get("location"));
    assert.equal(url.origin, "https://github.com");
    assert.equal(url.searchParams.get("scope"), "repo delete_repo");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    challenges.set(name, url.searchParams.get("code_challenge"));
    const path = "/auth/github/callback?code=" + name + "&state=" + url.searchParams.get("state");
    const browser = { headers: { Cookie: cookie(start, "nova_login") } };
    assert.match((await get(path)).headers.get("location"), /auth=expired/);
    const callback = await get(path, browser);
    assert.equal(callback.headers.get("location"), origin + "/" + (outcome ?? ""));
    assert.match((await get(path, browser)).headers.get("location"), /auth=expired/);
    if (outcome) return;
    const raw = cookie(callback, "nova_session");
    assert.match(callback.headers.getSetCookie().at(-1), /HttpOnly/);
    return { headers: { Cookie: raw, "X-Workspace-Account": String(identities[name]) } };
  }
  for (const path of ["/tools", "/health", "/conversations"]) assert.equal((await get(path)).status, 401);
  assert.equal((await post("/chat", {}, null)).status, 401);
  assert.equal((await post("/chat/confirm", {}, null)).status, 401);
  assert.equal((await (await get("/auth/session")).json()).user, null);
  await authorize("partial", "?auth=permissions");
  const alice = await authorize("alice");
  const bob = await authorize("bob");
  assert.deepEqual((await (await get("/auth/session", alice)).json()).user, { id: "17", login: "alice" });
  assert.ok(!JSON.stringify(await db.collection("accounts").find().toArray()).includes("fixture-"));
  assert.equal((await post("/chat", {}, alice, "https://other.invalid")).status, 403);
  assert.equal((await get("/tools", { headers: { ...bob.headers, "X-Workspace-Account": "17" } })).status, 409);
  const catalog = (await (await get("/tools", alice)).json()).tools;
  assert.equal(catalog.find(tool => tool.name === "create_repo").requiresConfirmation, true);
  assert.equal(catalog.find(tool => tool.name === "get_repo").requiresConfirmation, false);
  assert.equal((await post("/chat", { message: " " }, alice)).status, 400);
  assert.equal((await post("/chat", { message: "hi", history: [] }, alice)).status, 400);
  const malformed = await fetch(base + "/chat", { method: "POST", headers: { ...alice.headers, Origin: origin, "Content-Type": "application/json" }, body: "{" });
  assert.equal((await malformed.json()).error.code, "INVALID_JSON");
  const invalid = await post("/chat", { threadId: randomUUID(), messageId: randomUUID(), revision: 0, message: "invalid" }, alice);
  assert.equal((await invalid.json()).thread.messages[1].text, "Enter a repository name.");
  assert.equal(calls.length, 0);
  const turn = { threadId: randomUUID(), messageId: randomUUID(), revision: 0, message: "read" };
  const bobTurn = { ...turn, threadId: randomUUID(), messageId: randomUUID() };
  const reads = await Promise.all([post("/chat", turn, alice), post("/chat", bobTurn, bob)]);
  assert.deepEqual(reads.map(response => response.status), [200, 200]);
  assert.deepEqual(calls.map(call => call.token).sort(), ["fixture-alice", "fixture-bob"]);
  assert.equal((await reads[0].json()).thread.messages[1].text, "The branch is main.");
  assert.equal((await post("/chat", turn, alice)).status, 200);
  assert.equal(calls.length, 2);
  assert.equal((await get("/conversations/" + turn.threadId, bob)).status, 404);
  assert.deepEqual((await (await get("/conversations", bob)).json()).threads.map(row => row.id), [bobTurn.threadId]);
  const follow = async (message, revision) => post("/chat", { ...turn, message, messageId: randomUUID(), revision }, alice);
  assert.equal((await follow("continue", 1)).status, 200);
  assert.equal((await follow("create", 1)).status, 409);
  const proposal = (await (await follow("create", 2)).json()).thread.proposal;
  const body = { threadId: turn.threadId, confirmationId: proposal.id, arguments: { name: "wrong" } };
  base = await boot(); // A separate app instance shares only MongoDB with the first one.
  assert.equal((await post("/chat/confirm", body, bob)).status, 404);
  const outcomes = await Promise.all([post("/chat/confirm", body, alice), post("/chat/confirm", body, alice)]);
  assert.deepEqual(outcomes.map(row => row.status).sort(), [200, 404]);
  assert.equal(calls.length, 3);
  assert.equal(calls.at(-1).token, "fixture-alice");
  assert.equal(calls.at(-1).name, "sample");
  const saved = (await (await get("/conversations/" + turn.threadId, alice)).json()).thread;
  const second = (await (await follow("create", saved.revision)).json()).thread.proposal;
  const cancel = { ...body, confirmationId: second.id };
  assert.equal((await post("/chat/cancel", cancel, alice)).status, 200);
  assert.equal((await post("/chat/confirm", cancel, alice)).status, 404);
  assert.equal(calls.length, 3);
  const afterCancel = (await (await get("/conversations/" + turn.threadId, alice)).json()).thread;
  const expiring = (await (await follow("create", afterCancel.revision)).json()).thread.proposal;
  await db.collection("conversations").updateOne({ _id: turn.threadId }, { $set: { "proposal.expiresAt": new Date(0) } });
  assert.equal((await post("/chat/confirm", { ...body, confirmationId: expiring.id }, alice)).status, 404);
  assert.equal((await (await get("/conversations/" + turn.threadId, alice)).json()).thread.proposal, null);
  assert.equal(calls.length, 3);
  assert.equal((await post("/auth/logout", {}, { headers: { ...alice.headers, "X-Workspace-Account": "28" } })).status, 409);
  assert.equal((await post("/auth/logout", {}, alice)).status, 200);
  assert.equal((await get("/tools", alice)).status, 401);
  const returning = await authorize("alice");
  assert.equal((await get("/conversations/" + turn.threadId, returning)).status, 200);
  revoked = true;
  const rejected = await post("/chat", { ...bobTurn, messageId: randomUUID(), revision: 1 }, bob);
  assert.equal(rejected.status, 401);
  assert.equal((await (await get("/auth/session", bob)).json()).user, null);
});
