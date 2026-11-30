import { randomUUID } from "node:crypto";
import Ajv from "ajv";
import { HttpError } from "../http-error.js";

const readOnlyTools = new Set([
  "list_repos", "get_repo", "list_branches", "get_readme", "list_prs", "get_pr", "check_sync",
]);
const maxToolRounds = 3;
const maxParallelReads = 8;
const maxToolText = 24_000;
const confirmationTtl = 5 * 60_000;
const maxPendingConfirmations = 100;

function toGeminiContents(history, message) {
  const contents = [];
  for (const entry of [...history, { role: "user", text: message }]) {
    const role = entry.role === "assistant" ? "model" : "user";
    if (contents.length === 0 && role === "model") continue;
    const previous = contents.at(-1);
    if (previous?.role === role) {
      previous.parts.push({ text: entry.text });
    } else {
      contents.push({ role, parts: [{ text: entry.text }] });
    }
  }
  return contents;
}

function toolOutput(result) {
  const text = result.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n")
    .trim();
  // Some existing GitHub handlers report failures through their text payload.
  const ok = !result.isError && !text.startsWith("❌");
  const output = text || (ok ? "The GitHub tool returned no text." : "The GitHub tool reported an error.");
  return { ok, output };
}

export function createChatService({ mcp, gemini }) {
  const ajv = new Ajv({ useDefaults: true, ownProperties: true });
  ajv.addFormat("uri", (value) => URL.canParse(value));
  const validations = new WeakMap();
  const pending = new Map();

  async function listTools() {
    const tools = await mcp.getTools();
    return tools.map(({ name, description, inputSchema }) => ({
      name,
      description: description ?? "",
      inputSchema,
      requiresConfirmation: !readOnlyTools.has(name),
    }));
  }

  function getArguments(tool, call) {
    const args = structuredClone(call.args === undefined ? {} : call.args);
    let validate = validations.get(tool.inputSchema);
    if (!validate) {
      validate = ajv.compile({ ...tool.inputSchema, additionalProperties: false });
      validations.set(tool.inputSchema, validate);
    }
    return validate(args) ? args : null;
  }

  function proposeChange(name, args, origin, toolCalls) {
    const now = Date.now();
    for (const [id, action] of pending) {
      if (action.expiresAt <= now) pending.delete(id);
    }
    if (pending.size >= maxPendingConfirmations) {
      throw new HttpError(429, "TOO_MANY_CONFIRMATIONS", "Too many GitHub changes are awaiting confirmation.");
    }

    const id = randomUUID();
    const expiresAt = now + confirmationTtl;
    pending.set(id, { name, args, expiresAt, origin });
    return {
      status: "confirmation_required",
      reply: `Review and confirm the GitHub action ${name}.`,
      toolCalls,
      confirmation: { id, tool: name, arguments: args, expiresAt: new Date(expiresAt).toISOString() },
    };
  }

  async function chat(message, history, origin, signal) {
    const tools = await listTools();
    const catalog = new Map(tools.map((tool) => [tool.name, tool]));
    const declarations = tools.map(({ name, description, inputSchema }) => ({
      name,
      description,
      parametersJsonSchema: {
        type: "object",
        properties: inputSchema.properties,
        required: inputSchema.required,
        additionalProperties: false,
      },
    }));
    const contents = toGeminiContents(history, message);
    const toolCalls = [];

    for (let round = 0; round <= maxToolRounds; round += 1) {
      const mode = round < maxToolRounds ? "AUTO" : "NONE";
      const content = await gemini.generate(contents, declarations, mode, signal);
      const calls = content.parts.flatMap((part) => part.functionCall ? [part.functionCall] : []);
      if (calls.length === 0) {
        const reply = content.parts.filter((part) => !part.thought && part.text)
          .map((part) => part.text).join("").trim();
        if (!reply) throw new HttpError(502, "GEMINI_EMPTY_RESPONSE", "Gemini returned no reply text.");
        return { status: "completed", reply, toolCalls };
      }
      if (mode === "NONE" || calls.length > maxParallelReads) {
        throw new HttpError(502, "GEMINI_TOOL_LIMIT", "Gemini requested too many GitHub tool calls.");
      }

      const requests = calls.map((call) => {
        const tool = catalog.get(call.name);
        return { call, tool, args: tool ? getArguments(tool, call) : null };
      });
      const changes = requests.filter(({ tool, args }) => tool?.requiresConfirmation && args);
      if (changes.length === 1) {
        const { call, args } = changes[0];
        return proposeChange(call.name, args, origin, toolCalls);
      }
      if (changes.length > 1) {
        return { status: "completed", reply: "Please request one GitHub change at a time.", toolCalls };
      }

      const results = await Promise.all(requests.map(async ({ call, args }) => {
        if (!args) return { ok: false, output: "The requested tool or its arguments are invalid." };
        return toolOutput(await mcp.callTool(call.name, args, signal));
      }));
      toolCalls.push(...results.map(({ ok }, index) => ({ name: calls[index].name, ok })));

      // Preserve Gemini's original parts and thought signatures when sending tool results.
      contents.push(content, {
        role: "user",
        parts: calls.map(({ name, id }, index) => {
          const { ok, output } = results[index];
          const text = output.length > maxToolText ? `${output.slice(0, maxToolText)}\n[Output truncated]` : output;
          return { functionResponse: { name, id, response: ok ? { output: text } : { error: text } } };
        }),
      });
    }
  }

  async function confirm(id, origin, signal) {
    const action = pending.get(id);
    if (!action || action.expiresAt <= Date.now() || action.origin !== origin) {
      if (action?.expiresAt <= Date.now()) pending.delete(id);
      throw new HttpError(404, "CONFIRMATION_NOT_FOUND", "This confirmation is unavailable or expired.");
    }

    // Consume the token before calling MCP so parallel requests cannot replay it.
    pending.delete(id);
    let result;
    try {
      result = await mcp.callTool(action.name, action.args, signal);
    } catch {
      throw new HttpError(502, "GITHUB_CHANGE_UNVERIFIED", "The GitHub change could not be verified. Check GitHub before retrying.");
    }
    const { ok, output } = toolOutput(result);
    return { status: "completed", reply: output, toolCalls: [{ name: action.name, ok }] };
  }

  return { listTools, chat, confirm };
}
