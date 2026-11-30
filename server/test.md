# Backend setup and testing

## Start the backend

Run these commands from the project root with Node.js 22 or newer.

```powershell
npm ci --prefix github-mcp-server
npm ci --prefix server
npm start --prefix server
```

The backend starts the GitHub MCP process automatically. It reads `GEMINI_API_KEY` from `server/.env` and uses `gemini-3.1-flash-lite` by default. Set `GEMINI_MODEL` in that file to override the model. The MCP process reads `GITHUB_TOKEN` from `github-mcp-server/.env`. You can also set `GITHUB_TOKEN` in `server/.env` to override it. Keep both credentials server-side.

The API listens on `http://127.0.0.1:5000` by default. If your `server/.env` sets a different `PORT`, use that port in the examples. `npm run dev --prefix server` starts the backend in watch mode.

## Test the routes from PowerShell

| Route | Purpose |
| --- | --- |
| `GET /` | Check that Express is running. |
| `GET /api/health` | Ping the MCP process and check that a Gemini key is configured. |
| `GET /api/tools` | List discovered MCP tools, their input schemas, and which ones require confirmation. |
| `POST /api/chat` | Send a message and optional conversation history. Gemini selects and runs read tools as needed. |
| `POST /api/chat/confirm` | Execute a specific GitHub change that the user has reviewed. |

```powershell
$base = 'http://127.0.0.1:5000'
Invoke-RestMethod "$base/"
Invoke-RestMethod "$base/api/health"
(Invoke-RestMethod "$base/api/tools").tools | Select-Object name, requiresConfirmation
```

A healthy backend returns `{"status":"ok","mcp":"connected","geminiConfigured":true}`. Use the chat route to verify the Gemini key, model, and GitHub access end to end.

```powershell
$read = @{
  message = 'What is the default branch of the public GitHub repository octocat/Hello-World? Use the GitHub tool.'
} | ConvertTo-Json

$reply = Invoke-RestMethod -Method Post -Uri "$base/api/chat" -ContentType 'application/json' -Body $read
$reply | ConvertTo-Json -Depth 8
```

Expect `status: completed`, an answer in `reply`, and an entry with `name: get_repo` and `ok: true` in `toolCalls`. Try a plain message such as `Explain what a pull request is in one sentence.` to see a response without a tool call.

### Test a GitHub change

Use a repository you control. Update the owner, repository name, and source branch in this example.

```powershell
$write = @{
  message = 'Create a branch named mcp-backend-test in YOUR_OWNER/YOUR_TEST_REPO from main.'
} | ConvertTo-Json

$proposal = Invoke-RestMethod -Method Post -Uri "$base/api/chat" -ContentType 'application/json' -Body $write
$proposal | ConvertTo-Json -Depth 8
```

When `status` is `confirmation_required`, inspect `confirmation.tool` and `confirmation.arguments`. You can end the test here to verify that the backend proposes the change before executing it. To create the branch, send the returned ID after reviewing the proposal.

```powershell
if ($proposal.status -eq 'confirmation_required') {
  $approval = @{ confirmationId = $proposal.confirmation.id } | ConvertTo-Json
  Invoke-RestMethod -Method Post -Uri "$base/api/chat/confirm" -ContentType 'application/json' -Body $approval
}
```

Check the returned `reply` and `toolCalls[0].ok`, then verify the branch in GitHub. A confirmation ID expires after five minutes, can be used once, and is tied to the request's browser origin. Restarting the backend clears pending confirmations. Replaying an ID returns HTTP 404.

## Connect the React frontend

The Nova frontend already uses these routes. Run `npm run dev --prefix chat-interface` alongside the backend, then open `http://127.0.0.1:5173`. The Vite proxy forwards API requests to port 5000 by default. See the [frontend README](../chat-interface/README.md) for local configuration.

For Vite development, `http://localhost:5173` and `http://127.0.0.1:5173` are allowed by default. If Vite uses another origin, set `FRONTEND_ORIGINS` in `server/.env` to the exact frontend origin or a comma-separated list, then restart the backend. To override the API URL in the example, set `VITE_API_BASE_URL` in `chat-interface/.env.local`.

For a separate React client, these helpers show the API contract. The `messages` argument uses a `{ role, text }` shape.

```js
const apiBase = import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:5000";

async function postJson(path, body) {
  const response = await fetch(new URL(path, apiBase), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error?.message || `Request failed with HTTP ${response.status}`);
  }
  return data;
}

export function sendChat(text, messages) {
  const history = messages.slice(-20).map(({ role, text }) => ({ role, text }));
  return postJson("/api/chat", { message: text, history });
}

export function confirmChatAction(confirmationId) {
  return postJson("/api/chat/confirm", { confirmationId });
}
```

1. Call `await sendChat(text, messages)` using the conversation from before the new user message was added. Append the returned `reply` with `role: "assistant"` and display it as text. Show a pending state while the request runs and display caught errors.
2. If the response has `status: "confirmation_required"`, show the tool name and arguments with a Confirm button. Call `confirmChatAction(data.confirmation.id)` from the button handler. To cancel, clear the proposal from the UI.
3. Append the confirmation response's `reply` to the chat. If a tool returns `ok: false`, use the reply as feedback about the failure.

The backend uses the supplied history on each request. Send up to 20 previous messages with roles `user` and `assistant`, with up to 8,000 characters per message and a total JSON limit of 256 KB. The backend drops leading assistant greetings when sending context to Gemini.

API errors use `{ "error": { "code": "...", "message": "..." } }`. A health response with HTTP 503 instead returns the individual dependency status. For `GEMINI_REQUEST_FAILED`, verify the key and model in `server/.env`. For `MCP_UNAVAILABLE`, check that the sibling project's dependencies are installed. For a GitHub tool with `ok: false`, check its reply and the GitHub token permissions.

## Run automated checks

```powershell
npm test --prefix server
```

The tests exercise the HTTP routes, Gemini-to-MCP tool handling, input validation, and single-use confirmations with mocked dependencies. They run without credentials.
