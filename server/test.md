# Nova API

Use the [setup guide](../README.md) to configure the server and register the GitHub callback. API responses use `Cache-Control: no-store`. The browser sends the session cookie automatically on the website origin.

| Route | Purpose |
| --- | --- |
| `GET /api/auth/session` | Get `user` (null or an object with `id` and `login`) and the canonical `loginUrl`. |
| `GET /api/auth/github` | Start GitHub authorization through a browser navigation. |
| `GET /api/auth/github/callback` | Exchange a valid one-time callback and set the session cookie. |
| `POST /api/auth/logout` | Invalidate the current session. |
| `GET /api/health` | Check database connectivity and Gemini configuration. |
| `GET /api/tools` | Discover GitHub tools, schemas and confirmation requirements. |
| `GET /api/conversations` | List up to 50 conversation summaries. Pass the returned `next` value as `before` for older results. |
| `GET /api/conversations/:id` | Load an owned conversation with messages, revision and pending proposal. |
| `POST /api/chat` | Send a message using stored conversation context. |
| `POST /api/chat/confirm` | Execute the exact stored proposal once. |
| `POST /api/chat/cancel` | Cancel the stored proposal and record that choice. |

For protected endpoints, send the signed-in account ID from the session response as `X-Workspace-Account`. This detects account changes across browser tabs. The authenticated session determines ownership. POST requests require a JSON body and an `Origin` matching `APP_ORIGIN`.

Chat requests contain `threadId`, `messageId`, `revision` and `message`. Generate UUIDs for new threads and turns and use revision zero for a new chat. For retries reuse the same identifiers. For follow-ups use the revision from the returned thread. The server reads the last 20 messages from MongoDB.

Chat, confirm and cancel return `{ thread }`. If `thread.proposal` is present, display its tool and arguments. Send `{ threadId, confirmationId }` to confirm or cancel. Confirmations expire in five minutes. If an action's result is uncertain, check the repository before requesting the change again.

Errors use `{ error: { code, message } }`. On `SIGN_IN_REQUIRED` or `GITHUB_RECONNECT`, return to GitHub sign-in. On `ACCOUNT_CHANGED`, reload the session. On `CHAT_CHANGED`, fetch the current conversation before continuing.
