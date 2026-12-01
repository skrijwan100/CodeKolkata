import "dotenv/config";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createGithubServer } from "./src/create-server.js";
import { createGithubClient } from "./src/config/github.js";

// Standalone CLI. The web backend supplies a separate client for each request.
const server = createGithubServer(createGithubClient(process.env.GITHUB_TOKEN));
await server.connect(new StdioServerTransport());
