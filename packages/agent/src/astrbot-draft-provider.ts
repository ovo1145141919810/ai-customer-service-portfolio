import { z } from "zod";
import { MiniMaxProviderError, type MiniMaxProvider } from "./minimax-provider.js";
import {customerMemoryPrompt,marketingPrompt} from "./whatsapp-plugin-context.js";

const responseSchema = z.strictObject({
  id: z.string().min(1).max(128),
  model: z.literal("MiniMax-M3"),
  content: z.string().trim().min(1).max(16_384),
  usage: z.strictObject({
    promptTokens: z.number().int().nonnegative(),
    completionTokens: z.number().int().nonnegative(),
    totalTokens: z.number().int().nonnegative(),
  }).refine(usage => usage.totalTokens === usage.promptTokens + usage.completionTokens),
});

export function createAstrBotDraftProvider(options: {
  endpoint: string;
  token: string;
  fetch?: typeof fetch;
  expectedInputsDigest?: string;
  reviewProvider?: MiniMaxProvider;
}): MiniMaxProvider {
  const endpoint = new URL(options.endpoint);
  if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" ||
      !endpoint.port || endpoint.pathname !== "/internal/v1/draft" ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      !/^[A-Za-z0-9_-]{32,128}$/u.test(options.token) ||
      options.expectedInputsDigest !== undefined && !/^[a-f0-9]{64}$/u.test(options.expectedInputsDigest)) {
    throw new Error("invalid_astrbot_draft_configuration");
  }

  const fetchImpl = options.fetch ?? fetch;
  return {
    async complete({ messages, tools, signal, thinking, companyReviewRetry }) {
      const [system, prompt] = messages;
      if (tools?.length || messages.length !== 2 || system?.role !== "system" ||
          prompt?.role !== "user" || system.content.length > 24_000 || prompt.content.length > 24_000) {
        throw new MiniMaxProviderError("AstrBot draft input rejected", "invalid_response");
      }
      const purpose = system.content.startsWith("Review a proposed") ? "internal_review"
        : system.content.startsWith("Write the next Sandbox") ? "business_reply"
        : system.content.startsWith("Edit customer-facing") || system.content.startsWith("Write only the conversational")
          ? "internal_language" : undefined;
      const extraction = system.content.startsWith("Extract the actual customer requests for Sandbox from the whole current message");
      const objectCheck = system.content.startsWith("Identify the requested object and action");
      const contextualPrompt=!extraction&&!objectCheck&&purpose!=="internal_language"?customerMemoryPrompt(marketingPrompt(prompt.content)):prompt.content;
      const contextualMessages=contextualPrompt===prompt.content?messages:[system,{role:"user" as const,content:contextualPrompt}];
      const native = options.reviewProvider;
      if ((extraction || objectCheck) && !native) {
        throw new MiniMaxProviderError("Native request interpretation unavailable", "unavailable");
      }
      if (native && (extraction || objectCheck || purpose === "internal_review" || system.content.startsWith("Edit customer-facing business reply"))) {
        const quickReview = companyReviewRetry && system.content.startsWith("Review a proposed Sandbox customer-service reply");
        const result = await native.complete({ messages:contextualMessages,
          ...(extraction && thinking !== "adaptive" ? {thinking:"disabled",literalRequestExtraction:true} :
            {thinking:quickReview ? "disabled" : "adaptive"}), ...(signal ? { signal } : {}) });
        if(result.toolCalls.length||!responseSchema.safeParse({id:result.id,model:result.model,content:result.content,usage:result.usage}).success)
          throw new MiniMaxProviderError("MiniMax native result rejected", "invalid_response");
        return result;
      }
      let response: Response;
      try {
        response = await fetchImpl(endpoint.href, {
          method: "POST",
          redirect: "error",
          cache: "no-store",
          headers: { authorization: "Bearer " + options.token, "content-type": "application/json",
            ...(options.expectedInputsDigest ? {"x-sandbox-expected-draft-inputs-sha256":options.expectedInputsDigest} : {}) },
          body: JSON.stringify({ system: system.content, prompt: contextualPrompt, ...(purpose ? { purpose } : {}) }),
          signal: signal ? AbortSignal.any([signal,AbortSignal.timeout(35_000)]) : AbortSignal.timeout(35_000),
        });
      } catch (error) {
        const timeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        throw new MiniMaxProviderError("AstrBot draft request failed", timeout ? "timeout" : "unavailable");
      }
      if (!response.ok) {
        const category = response.status === 401 || response.status === 403 ? "authentication"
          : response.status === 429 ? "rate_limited" : response.status === 504 ? "timeout" : "unavailable";
        throw new MiniMaxProviderError("AstrBot draft request failed", category, response.status);
      }
      if(options.expectedInputsDigest && response.headers.get('x-sandbox-draft-inputs-sha256')!==options.expectedInputsDigest)
        throw new MiniMaxProviderError("AstrBot draft inputs changed", "invalid_response");
      const result = responseSchema.safeParse(await response.json().catch(() => null));
      if (!result.success) throw new MiniMaxProviderError("AstrBot draft result rejected", "invalid_response");
      return {
        ...result.data,
        toolCalls: [],
        continuationMessage: { role: "assistant", content: result.data.content },
      };
    },
  };
}
