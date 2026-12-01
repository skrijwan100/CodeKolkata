import { HttpError } from "../http-error.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createGithubServer } from "../../../github-mcp-server/src/create-server.js";
import { createGithubClient } from "../../../github-mcp-server/src/config/github.js";

// Each transport pair and every registered tool closure belongs to one request.
export async function withMcp(token, run, githubClient = createGithubClient(token)) {
  let rejected = false;
  githubClient.hook.error("request", error => {
    if (error.status === 401) rejected = true;
    throw error;
  });
  const server = createGithubServer(githubClient);
  const client = new Client({ name: "nova", version: "1.0.0" });
  const [incoming, outgoing] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(outgoing);
    await client.connect(incoming);
    return await run({
      async getTools() { return (await client.listTools()).tools; },
      async callTool(name, args, signal) {
        const result = await client.callTool({ name, arguments: args }, undefined, { signal, timeout: 25_000 });
        if (rejected) throw new HttpError(401, "GITHUB_RECONNECT", "Reconnect your GitHub account to continue.");
        return result;
      },
    });
  } finally {
    await Promise.allSettled([client.close(), server.close()]);
  }
}
