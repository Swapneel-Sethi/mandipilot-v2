export const ADAPTION_DEFAULT_MODEL = "qwen3.5-397b";
export const ADAPTION_DEFAULT_BASE_URL = "https://api.prod.adaptionlabs.ai/api/v1";

export const AGENT_ENV_VAR_NAMES = {
  apiKey: "ADAPTION_API_KEY",
  model: "ADAPTION_MODEL",
  baseUrl: "ADAPTION_BASE_URL",
} as const;

export type AdaptionConfig = {
  apiKey: string;
  model: string;
  baseUrl: string;
};

export type AdaptionConfigResult =
  | { status: "ready"; config: AdaptionConfig }
  | { status: "missing_api_key" }
  | { status: "invalid_config"; reason: string };

export class AdaptionClientError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "AdaptionClientError";
    this.status = status;
  }
}

export type AdaptionResponseRequest = {
  model: string;
  instructions: string;
  input: unknown[];
  tools: unknown[];
  store: boolean;
  previous_response_id?: string;
  stream: true;
};

export type AdaptionFunctionCall = {
  callId: string;
  name: string;
  arguments: unknown;
};

export type AdaptionResponse = {
  id: string;
  output: Array<Record<string, unknown>>;
  outputText: string;
  status?: string;
};

export type AdaptionStreamHandlers = {
  onTextDelta: (text: string) => void;
  onResponse: (response: AdaptionResponse) => void;
};

export function resolveAdaptionConfig(
  env: Record<string, string | undefined> = process.env,
): AdaptionConfigResult {
  const apiKey = env[AGENT_ENV_VAR_NAMES.apiKey]?.trim();
  if (apiKey === undefined || apiKey.length === 0) {
    return { status: "missing_api_key" };
  }

  const model = env[AGENT_ENV_VAR_NAMES.model]?.trim();
  const baseUrl = env[AGENT_ENV_VAR_NAMES.baseUrl]?.trim();

  if (model !== undefined && model.length === 0) {
    return { status: "invalid_config", reason: "ADAPTION_MODEL is empty" };
  }
  if (baseUrl !== undefined && baseUrl.length === 0) {
    return { status: "invalid_config", reason: "ADAPTION_BASE_URL is empty" };
  }

  return {
    status: "ready",
    config: {
      apiKey,
      model:
        model === undefined || model.length === 0
          ? ADAPTION_DEFAULT_MODEL
          : model,
      baseUrl:
        baseUrl === undefined || baseUrl.length === 0
          ? ADAPTION_DEFAULT_BASE_URL
          : baseUrl.replace(/\/+$/, ""),
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseOutputText(record: Record<string, unknown>): string {
  const outputText = record.output_text;
  if (typeof outputText === "string") {
    return outputText;
  }

  const output = record.output;
  if (!Array.isArray(output)) {
    return "";
  }

  const parts: string[] = [];
  for (const item of output) {
    if (!isRecord(item)) {
      continue;
    }
    const content = item.content;
    if (!Array.isArray(content)) {
      continue;
    }
    for (const part of content) {
      if (
        isRecord(part) &&
        part.type === "output_text" &&
        typeof part.text === "string"
      ) {
        parts.push(part.text);
      }
    }
  }
  return parts.join("");
}

function parseResponse(value: unknown): AdaptionResponse {
  if (!isRecord(value)) {
    throw new AdaptionClientError("Adaption response payload is malformed");
  }
  const id = value.id;
  const output = value.output;
  if (typeof id !== "string" || id.length === 0) {
    throw new AdaptionClientError("Adaption response is missing an id");
  }
  if (!Array.isArray(output)) {
    throw new AdaptionClientError("Adaption response is missing output items");
  }
  return {
    id,
    output: output.filter(isRecord),
    outputText: parseOutputText(value),
    status: typeof value.status === "string" ? value.status : undefined,
  };
}

export function functionCallsFromResponse(
  response: AdaptionResponse,
): AdaptionFunctionCall[] {
  return response.output
    .filter((item) => item.type === "function_call")
    .map((item) => {
      const callId = item.call_id;
      const name = item.name;
      const args = item.arguments;
      if (typeof callId !== "string" || typeof name !== "string") {
        throw new AdaptionClientError("Adaption function call is malformed");
      }
      return {
        callId,
        name,
        arguments: args ?? {},
      };
    });
}

function sseBlocks(buffer: string): { blocks: string[]; rest: string } {
  const parts = buffer.split(/\r?\n\r?\n/);
  const rest = parts.pop() ?? "";
  return { blocks: parts, rest };
}

function dataFromBlock(block: string): string | null {
  const lines = block.split(/\r?\n/);
  const dataLines: string[] = [];
  for (const line of lines) {
    if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trim());
    }
  }
  if (dataLines.length === 0) {
    return null;
  }
  return dataLines.join("\n");
}

export async function streamAdaptionResponse(
  config: AdaptionConfig,
  request: AdaptionResponseRequest,
  handlers: AdaptionStreamHandlers,
): Promise<AdaptionResponse> {
  const requestBody = {
    model: request.model,
    instructions: request.instructions,
    input: request.input,
    tools: request.tools,
    store: request.store,
    ...(request.previous_response_id === undefined
      ? {}
      : { previous_response_id: request.previous_response_id }),
    stream: true,
  };

  const response = await fetch(
    `${config.baseUrl}/responses`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.apiKey}`,
        "content-type": "application/json",
        accept: "text/event-stream",
      },
      body: JSON.stringify(requestBody),
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    },
  );

  if (!response.ok || response.body === null) {
    throw new AdaptionClientError(
      `Adaption request failed with status ${String(response.status)}`,
      response.status,
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed: AdaptionResponse | null = null;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });

      const { blocks, rest } = sseBlocks(buffer);
      buffer = rest;

      for (const block of blocks) {
        const data = dataFromBlock(block);
        if (data === null || data === "[DONE]") {
          continue;
        }

        let event: unknown;
        try {
          event = JSON.parse(data);
        } catch {
          throw new AdaptionClientError("Adaption stream returned malformed data");
        }
        if (!isRecord(event)) {
          continue;
        }

        const eventType = event.type;
        if (eventType === "response.output_text.delta") {
          if (typeof event.delta === "string") {
            handlers.onTextDelta(event.delta);
          }
          continue;
        }
        if (
          eventType === "response.completed" ||
          eventType === "response.response.completed"
        ) {
          completed = parseResponse(event.response);
          handlers.onResponse(completed);
          continue;
        }
        if (eventType === "error") {
          throw new AdaptionClientError("Adaption stream returned an error event");
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (completed === null) {
    throw new AdaptionClientError("Adaption stream ended without a completed response");
  }

  return completed;
}