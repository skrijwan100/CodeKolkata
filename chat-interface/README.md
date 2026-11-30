# Nova GitHub Chat

Nova connects the React chat interface to the Express backend and its GitHub MCP tools.

## Run locally

From the repository root, install the dependencies.

```powershell
npm ci --prefix github-mcp-server
npm ci --prefix server
npm ci --prefix chat-interface
```

Start the backend in one terminal and the frontend in another.

```powershell
npm start --prefix server
```

```powershell
npm run dev --prefix chat-interface
```

Open http://127.0.0.1:5173. Vite forwards `/api` to the backend at `http://127.0.0.1:5000` by default. If the backend uses a different port, add `MCP_API_TARGET=http://127.0.0.1:YOUR_PORT` to `chat-interface/.env.local` and restart Vite.

The frontend reads the tool catalog from the backend. Open **MCP tools** to search the catalog and fill in a tool's inputs, or describe the task directly in chat. Review the exact arguments in **Review GitHub change** before confirming any write. Conversation history is kept in the current browser tab.

The backend reads `GEMINI_API_KEY` from `server/.env`. The MCP server reads `GITHUB_TOKEN` from `github-mcp-server/.env`. Both credentials stay on the server.

## Build and check

```powershell
npm run lint --prefix chat-interface
npm run build --prefix chat-interface
npm run preview --prefix chat-interface
```

The built frontend expects `/api` on the same origin. To call a separate backend origin, set `VITE_API_BASE_URL` before building and allow the frontend origin in the backend's `FRONTEND_ORIGINS`. See [backend tests and API examples](../server/test.md).
