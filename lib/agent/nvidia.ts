import type { AdaptionConfig, AdaptionResponse, AdaptionResponseRequest, AdaptionStreamHandlers } from "./adaption.ts";

/** NVIDIA NIM's OpenAI-compatible Chat Completions endpoint is stateless. */
export const NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";
export const NVIDIA_DEFAULT_MODEL = "nvidia/nemotron-3-ultra-550b-a55b";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Translate the runtime's Responses-style tool transcript into Chat messages. */
export function nvidiaMessages(instructions: string, input: unknown[]): unknown[] {
  const messages: Record<string, unknown>[] = [{ role: "system", content: instructions }];
  for (let i = 0; i < input.length; i++) {
    const item = input[i];
    if (!record(item)) continue;
    if ((item.role === "user" || item.role === "assistant") && typeof item.content === "string") {
      messages.push({ role: item.role, content: item.content });
    } else if (item.type === "function_call") {
      const calls: unknown[] = [];
      while (i < input.length && record(input[i]) && (input[i] as Record<string, unknown>).type === "function_call") {
        const call = input[i] as Record<string, unknown>;
        calls.push({ id: call.call_id, type: "function", function: { name: call.name, arguments: typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments ?? {}) } });
        i++;
      }
      i--;
      messages.push({ role: "assistant", content: null, tool_calls: calls });
    } else if (item.type === "function_call_output" && typeof item.call_id === "string") {
      messages.push({ role: "tool", tool_call_id: item.call_id, content: typeof item.output === "string" ? item.output : JSON.stringify(item.output) });
    }
  }
  return messages;
}

export async function streamNvidiaResponse(
  config: AdaptionConfig,
  request: AdaptionResponseRequest,
  handlers: AdaptionStreamHandlers,
  fetchImpl: typeof fetch = fetch,
): Promise<AdaptionResponse> {
  const tools = request.tools.filter(record).map(tool => ({
    type: "function", function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }));
  const response = await fetchImpl(`${NVIDIA_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${config.apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ model: config.model, messages: nvidiaMessages(request.instructions, request.input), tools, stream: false, temperature: 0.1 }),
    cache: "no-store",
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`NVIDIA NIM request failed (${response.status})`);
  const data: unknown = await response.json();
  if (!record(data) || typeof data.id !== "string" || !Array.isArray(data.choices) || !record(data.choices[0]) || !record(data.choices[0].message)) {
    throw new Error("NVIDIA NIM returned an invalid response");
  }
  const message = data.choices[0].message;
  const outputText = typeof message.content === "string" ? message.content : "";
  const output: Array<Record<string, unknown>> = [];
  if (Array.isArray(message.tool_calls)) {
    for (const call of message.tool_calls) {
      if (!record(call) || typeof call.id !== "string" || !record(call.function) || typeof call.function.name !== "string" || typeof call.function.arguments !== "string") throw new Error("NVIDIA NIM returned a malformed tool call");
      output.push({ type: "function_call", call_id: call.id, name: call.function.name, arguments: call.function.arguments });
    }
  }
  const result: AdaptionResponse = { id: data.id, output, outputText, status: "completed" };
  if (outputText) handlers.onTextDelta(outputText);
  handlers.onResponse(result);
  return result;
}
