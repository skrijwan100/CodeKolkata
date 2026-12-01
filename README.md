# Nova GitHub Chat

Sign in with GitHub to chat about repositories, branches, READMEs and pull requests. Nova uses the signed-in account for each MCP tool call. MongoDB stores conversations, pending approvals, sessions and encrypted GitHub credentials. Users can switch devices and reopen their chats.

## Local setup

Use Node.js 22.13 or newer and MongoDB 5.0 or newer. Run the following from the repository root.

```powershell
npm ci --prefix github-mcp-server
npm ci --prefix server
npm ci --prefix chat-interface
if (!(Test-Path server/.env)) { Copy-Item server/.env.example server/.env }
```

1. Register a GitHub **OAuth App**. Set the homepage to `http://127.0.0.1:5173` and the authorization callback to `http://127.0.0.1:5173/api/auth/github/callback`. Copy the client ID and generate a client secret. [Register an OAuth App](https://github.com/settings/applications/new)
2. In `server/.env`, fill in `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `MONGODB_URI` (include the database name) and `GEMINI_API_KEY`. Set `APP_ORIGIN` to the homepage. The template uses the local MongoDB database `nova`.
3. If `TOKEN_ENCRYPTION_KEY` is blank, generate it with the command below and save the output in that field. Keep the same key across restarts and application instances. Back it up alongside your deployment secrets. Replacing the key requires migrating stored tokens or having users reconnect.

```powershell
node -p "require('node:crypto').randomBytes(32).toString('base64')"
```

Start the backend and frontend in separate terminals.

```powershell
npm start --prefix server
```

```powershell
npm run dev --prefix chat-interface
```

Open `http://127.0.0.1:5173`, select **Continue with GitHub**, authorize Nova, and ask “List my repositories.” The Vite development server proxies `/api` to port 5000. If you change the backend port, set `MCP_API_TARGET` in `chat-interface/.env.local` to its local URL. The web app obtains every GitHub token through OAuth.

## Account access and data

- GitHub grants `repo` for public and private repository operations and `delete_repo` for the delete-repository tool. Each operation is subject to the user's repository role and organization rules. Users review the proposed arguments before a write. [GitHub OAuth scopes](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps)
- OAuth uses a single-use, browser-bound state and PKCE. MongoDB stores access tokens encrypted with AES-256-GCM. The browser receives an HttpOnly session cookie. Sessions expire after seven days or at the GitHub token's expiry, whichever comes first. Users sign in again when access expires.
- Conversation text and tool output needed for an answer are sent to Gemini. Review your Gemini account’s data settings before enabling private repository access. MongoDB stores conversation text, so protect database access and backups accordingly.
- Sign out ends the current browser session. Users can also revoke Nova under **GitHub → Settings → Applications → Authorized OAuth Apps**. Their saved history is available after they authorize the same GitHub account again.
- The previous browser-only history had no account owner. Nova starts account history with the first signed-in conversation.

## Production

Build the frontend with `npm run build --prefix chat-interface`. Deploy the `server`, `github-mcp-server`, and built `chat-interface/dist` directories in the same relative layout. Install each backend package’s locked dependencies. With `NODE_ENV=production`, Express serves the built frontend and API together.

Set `APP_ORIGIN` to the public HTTPS origin and register that origin plus `/api/auth/github/callback` on a production GitHub OAuth App. Configure the production OAuth credentials, MongoDB URI, encryption key and Gemini key in the host’s secret store. Put Express behind an HTTPS reverse proxy. Set `HOST=0.0.0.0` when the hosting platform needs an externally reachable listener, and `PORT` to the assigned port. Start with `npm start --prefix server`. The server checks configuration, the build and database connectivity before listening.

## Verification

```powershell
npm test --prefix server
npm run lint --prefix chat-interface
npm run build --prefix chat-interface
```

The backend tests use real MongoDB and MCP transports with simulated GitHub and Gemini responses. By default they use local MongoDB on port 27017. Set `TEST_MONGODB_URI` to use a test MongoDB instance. The suite creates and removes its own randomly named database. See the [API reference](server/test.md).
