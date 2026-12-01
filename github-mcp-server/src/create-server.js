import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerRepoTools } from "./tools/repo.tools.js";
import { registerReadmeTools } from "./tools/readme.tools.js";
import { registerPrTools } from "./tools/pr.tools.js";

export function createGithubServer(octokit) {
  const server = new McpServer({ name: "github-mcp-server", version: "2.0.0" });
  registerRepoTools(server, octokit);
  registerReadmeTools(server, octokit);
  registerPrTools(server, octokit);
  return server;
}
