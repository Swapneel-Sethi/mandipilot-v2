import { withEconomicsContext } from "../../../lib/economics/context.ts";
import { ensureRuntimeRepository } from "../../../lib/market/runtime-repository.ts";
import { repositoryForArtifact } from "../../../lib/market/artifact-repository.ts";
import { z } from "zod";
import { runAgentTurn } from "../../../lib/agent/runtime.ts";

const AgentRequestBodySchema = z.strictObject({
  prompt: z.string().trim().min(1).max(1000),
  previousResponseId: z.string().min(1).max(200).optional(),
  conversation: z.array(z.strictObject({ prompt: z.string().max(1000), text: z.string().max(4000) })).max(4).optional(),
  // Transport-only field. The agent runtime verifies it before any authoritative use.
  previousDecisionArtifact: z.record(z.string(), z.unknown()).optional(),
});

function eventFrame(event: unknown): string {
  return `event: agent\ndata: ${JSON.stringify(event)}\n\n`;
}

export async function POST(request: Request): Promise<Response> {
  let prompt = "";
  let previousResponseId: string | undefined;
  let conversation: Array<{ prompt: string; text: string }> | undefined;
  let previousDecisionArtifact: Record<string, unknown> | undefined;

  try {
    const body: unknown = await request.json();
    const parsed = AgentRequestBodySchema.safeParse(body);
    if (!parsed.success) {
      throw new Error("INVALID_REQUEST");
    }
    prompt = parsed.data.prompt;
    previousResponseId = parsed.data.previousResponseId;
    conversation = parsed.data.conversation;
    previousDecisionArtifact = parsed.data.previousDecisionArtifact;
  } catch {
    return new Response(
      eventFrame({
        type: "error",
        code: "INVALID_REQUEST",
        message: "A non-empty prompt is required",
      }),
      {
        status: 200,
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
          "x-accel-buffering": "no",
        },
      },
    );
  }

  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: unknown) => {
        if (closed) {
          return;
        }
        try {
          controller.enqueue(encoder.encode(eventFrame(event)));
        } catch {
          closed = true;
        }
      };

      void (async () => {
        try {
          const active = await ensureRuntimeRepository();
          const repository = previousDecisionArtifact === undefined
            ? active
            : await repositoryForArtifact(previousDecisionArtifact, active);
          if (repository === null) throw new Error("Artifact snapshot is unavailable");
          await withEconomicsContext(repository, () => runAgentTurn({
            prompt,
            ...(conversation === undefined ? {} : { conversation }),
            ...(previousResponseId === undefined
              ? {}
              : { previousResponseId }),
            ...(previousDecisionArtifact === undefined
              ? {}
              : { previousDecisionArtifact }),
            emit: send,
            env: process.env,
          }));
        } catch {
          send({
            type: "error",
            code: "AGENT_STREAM_FAILED",
            message: "Agent run failed before completion",
          });
        } finally {
          closed = true;
          try {
            controller.close();
          } catch {
            // The client may have disconnected; closing twice is harmless.
          }
        }
      })();

      request.signal.addEventListener("abort", () => {
        closed = true;
        try {
          controller.close();
        } catch {
          // The stream may already be closed.
        }
      });
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}