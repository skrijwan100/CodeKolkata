import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { HttpError } from "../http-error.js";

export function createMcpClient({ mcpDirectory, githubToken }) {
  let connection;

  function getConnection() {
    if (connection) return connection;

    const client = new Client({ name: "github-chat-backend", version: "1.0.0" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["server.js"],
      cwd: mcpDirectory,
      // MCP stdout is reserved for JSON-RPC. Gemini's key stays in this process.
      env: {
        DOTENV_CONFIG_QUIET: "true",
        ...(githubToken && { GITHUB_TOKEN: githubToken }),
      },
    });

    const pending = (async () => {
      try {
        await client.connect(transport, { timeout: 5_000 });

        const tools = [];
        let cursor;
        do {
          const page = await client.listTools({ cursor }, { timeout: 5_000 });
          tools.push(...page.tools);
          cursor = page.nextCursor;
        } while (cursor);
        return { client, tools };
      } catch {
        await client.close();
        throw new HttpError(503, "MCP_UNAVAILABLE", "Could not connect to the GitHub MCP server.");
      }
    })();

    connection = pending;
    const clearConnection = () => {
      if (connection === pending) connection = undefined;
    };
    client.onclose = clearConnection;
    pending.catch(clearConnection);
    return pending;
  }

  return {
    async getTools() {
      const { tools } = await getConnection();
      return tools;
    },

    async ping() {
      const { client } = await getConnection();
      try {
        await client.ping({ timeout: 5_000 });
      } catch {
        throw new HttpError(503, "MCP_UNAVAILABLE", "The GitHub MCP server did not respond.");
      }
    },

    async callTool(name, args, signal) {
      const { client } = await getConnection();
      try {
        return await client.callTool({ name, arguments: args }, undefined, { timeout: 25_000, signal });
      } catch {
        throw new HttpError(502, "MCP_CALL_FAILED", `Could not get a result from the GitHub tool ${name}.`);
      }
    },

    async close() {
      const active = await connection?.catch(() => undefined);
      await active?.client.close();
    },
  };
}
