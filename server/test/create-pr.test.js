import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { octokit } from "../../github-mcp-server/src/config/github.js";
import { registerPrTools } from "../../github-mcp-server/src/tools/pr.tools.js";
import { createApp } from "../src/app.js";

const repo = { owner: "team", repo: "project" };
const request = { ...repo, title: "Fix login", head: "fix/login" };
const url = "https://github.com/team/project/pull/42";
const createRoute = "POST /repos/{owner}/{repo}/pulls";
const listRoute = "GET /repos/{owner}/{repo}/pulls";

function githubError(status, message) {
  return Object.assign(new Error("GitHub rejected the request"), {
    status,
    response: { data: { errors: [{ message }] } },
  });
}

test("create_pr handles default branches, forks, duplicates, and API errors through chat", async (t) => {
  const calls = [];
  let createError;
  let existing = [];
  const mockGitHub = (_request, options) => {
    const route = `${options.method} ${options.url}`;
    calls.push({ route, ...options });
    if (route === "GET /repos/{owner}/{repo}") return { data: { default_branch: "develop" } };
    if (route === listRoute) return { data: existing };
    assert.equal(route, createRoute);
    if (createError) throw createError;
    return { data: { number: 42, html_url: url, title: options.title, draft: options.draft } };
  };
  octokit.hook.wrap("request", mockGitHub);
  t.after(() => octokit.hook.remove("request", mockGitHub));

  const mcpServer = new McpServer({ name: "pr-regression", version: "1.0.0" });
  registerPrTools(mcpServer);
  const client = new Client({ name: "pr-regression-client", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await mcpServer.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => {
    await client.close();
    await mcpServer.close();
  });
  const { tools } = await client.listTools();
  const app = createApp({
    config: { frontendOrigins: new Set() },
    mcp: {
      async getTools() { return tools; },
      callTool(name, args) { return client.callTool({ name, arguments: args }); },
    },
    gemini: {
      async generate(contents, declarations) {
        const declaration = declarations.find(({ name }) => name === "create_pr");
        assert.ok(declaration.parametersJsonSchema.properties.head_repo.description);
        assert.ok(!declaration.parametersJsonSchema.required.includes("base"));
        return { role: "model", parts: [{
          functionCall: { name: "create_pr", args: JSON.parse(contents[0].parts[0].text) },
        }] };
      },
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));

  async function post(path, body) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  }

  async function create(args) {
    calls.length = 0;
    const proposal = await post("/api/chat", { message: JSON.stringify(args) });
    assert.equal(proposal.status, "confirmation_required");
    assert.equal(proposal.confirmation.tool, "create_pr");
    assert.equal(calls.length, 0);
    return post("/api/chat/confirm", { confirmationId: proposal.confirmation.id });
  }

  const success = await create({ ...request, draft: true, body: "Tested the login form." });
  assert.equal(success.toolCalls[0].ok, true);
  assert.ok(success.reply.includes(url));
  assert.deepEqual(calls.map(({ route }) => route), ["GET /repos/{owner}/{repo}", createRoute]);
  assert.equal(calls[1].base, "develop");
  assert.equal(calls[1].head, "fix/login");
  assert.equal(calls[1].draft, true);
  assert.equal(calls[1].body, "Tested the login form.");

  await create({ ...request, base: "main", head: "contributor:fix/login", head_repo: "project-fork" });
  assert.deepEqual(calls.map(({ route }) => route), [createRoute]);
  assert.equal(calls[0].head, "contributor:fix/login");
  assert.equal(calls[0].head_repo, "project-fork");

  await create({ ...request, base: "main", head: "main", head_repo: "another-fork" });
  assert.equal(calls[0].head, "team:main");
  assert.equal(calls[0].head_repo, "another-fork");

  const sameBranch = await create({ ...request, base: "main", head: "TEAM:main" });
  assert.equal(sameBranch.toolCalls[0].ok, false);
  assert.match(sameBranch.reply, /different source and target/);
  assert.equal(calls.length, 0);

  createError = githubError(422, "A pull request already exists for contributor:fix/login.");
  existing = [
    { head: { repo: { full_name: "contributor/other-fork" } }, number: 12, html_url: "https://github.com/team/project/pull/12" },
    { head: { repo: { full_name: "contributor/project-fork" } }, number: 42, html_url: url },
  ];
  const duplicate = await create({ ...request, base: "main", head: "contributor:fix/login", head_repo: "project-fork" });
  assert.equal(duplicate.toolCalls[0].ok, true);
  assert.ok(duplicate.reply.includes(url));
  assert.deepEqual(calls.map(({ route }) => route), [createRoute, listRoute]);
  assert.equal(calls[1].head, "contributor:fix/login");

  createError = githubError(422, "No commits between main and fix/login");
  const noCommits = await create({ ...request, base: "main" });
  assert.equal(noCommits.toolCalls[0].ok, false);
  assert.match(noCommits.reply, /Commit and push/);
  assert.equal(calls.length, 1);

  createError = githubError(403, "Resource not accessible by personal access token");
  const access = await create({ ...request, base: "main" });
  assert.equal(access.toolCalls[0].ok, false);
  assert.match(access.reply, /Pull requests write permission/);
});
