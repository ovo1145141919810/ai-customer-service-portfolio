import { z } from "zod";

export type MiniMaxWireToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

export type MiniMaxAssistantMessage = {
  role: "assistant";
  content?: string | null;
  tool_calls?: MiniMaxWireToolCall[];
  reasoning_details?: Record<string, unknown>[];
  [key: string]: unknown;
};

export type MiniMaxMessage =
  | {
      role: "system" | "user";
      content: string;
    }
  | MiniMaxAssistantMessage
  | {
      role: "tool";
      tool_call_id: string;
      content: string;
    };

export type MiniMaxToolDefinition = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type MiniMaxToolCall = {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
};

export type MiniMaxCompletionResult = {
  id: string;
  model: string;
  content: string;
  toolCalls: MiniMaxToolCall[];
  continuationMessage: MiniMaxAssistantMessage;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
};

export type MiniMaxErrorCategory =
  | "authentication"
  | "rate_limited"
  | "unavailable"
  | "timeout"
  | "invalid_response"
  | "provider_error";

export class MiniMaxProviderError extends Error {
  constructor(
    message: string,
    readonly category: MiniMaxErrorCategory,
    readonly status?: number,
    readonly usage: MiniMaxCompletionResult["usage"] | null = null,
    readonly finishReason: "length" | "content_filter" | "other" | null = null,
    readonly emptyLengthCompletion = false,
  ) {
    super(message);
    this.name = "MiniMaxProviderError";
  }
}

const toolCallSchema = z.object({
  id: z.string().min(1),
  type: z.literal("function"),
  function: z
    .object({
      name: z.string().min(1),
      arguments: z.string(),
    })
    .passthrough(),
}).passthrough();

const assistantMessageSchema = z
  .object({
    role: z.literal("assistant"),
    content: z.string().nullable().optional(),
    tool_calls: z.array(toolCallSchema).optional(),
    reasoning_details: z
      .array(z.record(z.string(), z.unknown()))
      .optional(),
  })
  .passthrough();

const baseResponseSchema = z.object({
  status_code: z.number().int(),
  status_msg: z.string().optional(),
});

const providerStatusEnvelopeSchema = z.object({
  base_resp: baseResponseSchema.pick({ status_code: true }),
}).passthrough();

const usageSchema = z.object({
  prompt_tokens: z.number().int().nonnegative(),
  completion_tokens: z.number().int().nonnegative(),
  total_tokens: z.number().int().nonnegative(),
});

const responseSchema = z.object({
  id: z.string().min(1),
  model: z.string().min(1),
  choices: z
    .array(
      z.object({
        finish_reason: z.string(),
        message: assistantMessageSchema,
      }),
    )
    .min(1),
  usage: usageSchema,
  base_resp: baseResponseSchema.optional(),
});

// A truncation may already contain a rejection. Only an empty assistant response can use the review repair slot.
const emptyLengthResponseSchema = responseSchema.extend({
  model: z.literal("MiniMax-M3"),
  error: z.never().optional(),
  choices: z.tuple([z.object({
    finish_reason: z.literal("length"),
    message: assistantMessageSchema.extend({
      content: z.string().trim().length(0).nullish(),
      tool_calls: z.tuple([]).optional(),
    }),
  })]),
});

function classifyHttpError(status: number): MiniMaxErrorCategory {
  if (status === 401 || status === 403) return "authentication";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "unavailable";
  return "provider_error";
}

function classifyProviderStatus(status: number): MiniMaxErrorCategory {
  if (status === 2049) return "authentication";
  return "provider_error";
}

function customerVisibleContent(content: string): string {
  let remaining = content;
  while (true) {
    const normalized = remaining.toLowerCase();
    const opening = normalized.indexOf("<think>");
    const closing = normalized.indexOf("</think>");

    if (opening === -1) {
      if (closing !== -1) {
        throw new MiniMaxProviderError(
          "MiniMax returned unmatched thinking delimiters",
          "invalid_response",
        );
      }
      return remaining.trim();
    }

    const closingAfterOpening = normalized.indexOf("</think>", opening + 7);
    if (closingAfterOpening === -1 || (closing !== -1 && closing < opening)) {
      throw new MiniMaxProviderError(
        "MiniMax returned incomplete thinking content",
        "invalid_response",
      );
    }

    remaining =
      remaining.slice(0, opening) + remaining.slice(closingAfterOpening + 8);
  }
}

function parseToolArguments(value: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new MiniMaxProviderError(
      "MiniMax returned malformed tool arguments",
      "invalid_response",
    );
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new MiniMaxProviderError(
      "MiniMax returned non-object tool arguments",
      "invalid_response",
    );
  }
  return parsed as Record<string, unknown>;
}

export interface MiniMaxProviderOptions {
  baseUrl: string;
  model: string;
  apiKey: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

type MiniMaxCompletionInput = {
  messages: MiniMaxMessage[];
  tools?: MiniMaxToolDefinition[];
  signal?: AbortSignal;
  companyReviewRetry?: true;
} & (
  { thinking?: "disabled" | "adaptive"; literalRequestExtraction?: never }
  | { thinking: "disabled"; literalRequestExtraction: true }
);

export interface MiniMaxProvider {
  complete(input: MiniMaxCompletionInput): Promise<MiniMaxCompletionResult>;
}

export function createMiniMaxProvider(
  options: MiniMaxProviderOptions,
): MiniMaxProvider {
  const fetchImpl = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 30_000;
  const endpoint = `${options.baseUrl.replace(/\/$/, "")}/chat/completions`;

  return {
    async complete(input: MiniMaxCompletionInput): Promise<MiniMaxCompletionResult> {
      if (input.thinking !== undefined && options.model !== "MiniMax-M3") {
        throw new MiniMaxProviderError("Thinking control requires MiniMax-M3", "invalid_response");
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      let usage: MiniMaxCompletionResult["usage"] | null = null;

      try {
        const response = await fetchImpl(endpoint, {
          method: "POST",
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model: options.model,
            messages: input.messages,
            stream: false,
            ...(input.thinking === "adaptive" || input.literalRequestExtraction
              ? {max_completion_tokens:4_096,thinking:{type:input.thinking},reasoning_split:true}
              : {max_tokens:2_048,...(input.thinking === "disabled" ? {thinking:{type:"disabled"}} : {})}),
            ...(input.tools
              ? {
                  tools: input.tools.map((tool) => ({
                    type: "function",
                    function: tool,
                  })),
                }
              : {}),
          }),
          signal: input.signal ? AbortSignal.any([controller.signal,input.signal]) : controller.signal,
        });

        if (!response.ok) {
          throw new MiniMaxProviderError(
            `MiniMax request failed with HTTP ${response.status}`,
            classifyHttpError(response.status),
            response.status,
          );
        }

        let raw: unknown;
        try {
          raw = await response.json();
        } catch {
          if (controller.signal.aborted) {
            throw new MiniMaxProviderError(
              "MiniMax request timed out",
              "timeout",
            );
          }
          throw new MiniMaxProviderError(
            "MiniMax returned a non-JSON response",
            "invalid_response",
          );
        }

        const suppliedUsage = usageSchema.safeParse(
          raw && typeof raw === "object" ? (raw as Record<string, unknown>).usage : undefined,
        );
        if (suppliedUsage.success) {
          usage = {
            promptTokens: suppliedUsage.data.prompt_tokens,
            completionTokens: suppliedUsage.data.completion_tokens,
            totalTokens: suppliedUsage.data.total_tokens,
          };
        }

        const statusEnvelope = providerStatusEnvelopeSchema.safeParse(raw);
        if (
          statusEnvelope.success &&
          statusEnvelope.data.base_resp.status_code !== 0
        ) {
          const status = statusEnvelope.data.base_resp.status_code;
          throw new MiniMaxProviderError(
            `MiniMax returned provider status ${status}`,
            classifyProviderStatus(status),
          );
        }

        const finish = z.object({choices:z.array(z.object({finish_reason:z.string()})).min(1)}).safeParse(raw);
        const finishReason = finish.success ? finish.data.choices[0]!.finish_reason : undefined;
        if (finishReason && finishReason !== "stop" && finishReason !== "tool_calls") {
          throw new MiniMaxProviderError("MiniMax returned incomplete output", "invalid_response", undefined, usage,
            finishReason === "length" || finishReason === "content_filter" ? finishReason : "other",
            finishReason === "length" && input.thinking === "adaptive" && emptyLengthResponseSchema.safeParse(raw).success);
        }

        const parsed = responseSchema.safeParse(raw);
        if (!parsed.success) {
          throw new MiniMaxProviderError(
            "MiniMax returned an unexpected response shape",
            "invalid_response",
          );
        }

        if (parsed.data.base_resp && parsed.data.base_resp.status_code !== 0) {
          throw new MiniMaxProviderError(
            `MiniMax returned provider status ${parsed.data.base_resp.status_code}`,
            classifyProviderStatus(parsed.data.base_resp.status_code),
          );
        }

        const choice = parsed.data.choices[0];
        if (!choice) {
          throw new MiniMaxProviderError(
            "MiniMax response did not contain a choice",
            "invalid_response",
          );
        }

        if (
          choice.finish_reason !== "stop" &&
          choice.finish_reason !== "tool_calls"
        ) {
          throw new MiniMaxProviderError(
            `MiniMax returned incomplete output (${choice.finish_reason})`,
            "invalid_response",
          );
        }

        const message = choice.message;
        const toolCalls = (message.tool_calls ?? []).map((toolCall) => ({
          id: toolCall.id,
          name: toolCall.function.name,
          arguments: parseToolArguments(toolCall.function.arguments),
        }));
        if (
          (choice.finish_reason === "tool_calls" && toolCalls.length === 0) ||
          (choice.finish_reason === "stop" && toolCalls.length > 0)
        ) {
          throw new MiniMaxProviderError(
            "MiniMax returned inconsistent tool-call output",
            "invalid_response",
          );
        }

        const content = customerVisibleContent(message.content ?? "");
        if (choice.finish_reason === "stop" && content.length === 0) {
          throw new MiniMaxProviderError(
            "MiniMax returned an empty draft",
            "invalid_response",
          );
        }

        return {
          id: parsed.data.id,
          model: parsed.data.model,
          content,
          toolCalls,
          continuationMessage: message as MiniMaxAssistantMessage,
          usage: {
            promptTokens: parsed.data.usage.prompt_tokens,
            completionTokens: parsed.data.usage.completion_tokens,
            totalTokens: parsed.data.usage.total_tokens,
          },
        };
      } catch (error) {
        if (error instanceof MiniMaxProviderError) {
          throw new MiniMaxProviderError(error.message, error.category, error.status, usage ?? error.usage, error.finishReason, error.emptyLengthCompletion);
        }
        if (controller.signal.aborted) {
          throw new MiniMaxProviderError(
            "MiniMax request timed out",
            "timeout",
          );
        }
        throw new MiniMaxProviderError(
          "MiniMax request failed before receiving a complete response",
          "unavailable",
        );
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}
