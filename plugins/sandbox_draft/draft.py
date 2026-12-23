import asyncio
import logging
import time

from .provider_settings import BUSINESS_PROVIDER_ID


class DraftError(ValueError):
    pass


def parse_draft_request(payload):
    if not isinstance(payload, dict) or payload.keys() not in ({"system", "prompt"}, {"system", "prompt", "purpose"}):
        raise DraftError("invalid_draft_request")
    purpose = payload.get("purpose", "customer_reply")
    if not isinstance(purpose, str) or purpose not in ("customer_reply", "business_reply", "internal_review", "internal_language"):
        raise DraftError("invalid_draft_request")
    if any(
        not isinstance(payload[key], str) or not payload[key].strip() or len(payload[key]) > 24_000
        for key in ("system", "prompt")
    ):
        raise DraftError("invalid_draft_request")
    return payload["system"], payload["prompt"]


async def generate_draft(context, provider_id, persona_id, payload, style_guidance="", *, persona_prompt=None):
    instructions, prompt = parse_draft_request(payload)
    system_prompt = instructions
    business = payload.get("purpose") == "business_reply"
    if payload.get("purpose", "customer_reply") in ("customer_reply", "business_reply"):
        if persona_prompt is None:
            persona = context.persona_manager.get_persona_v3_by_id(persona_id)
            if not persona or not persona.get("prompt"):
                raise DraftError("persona_not_configured")
            persona_prompt = persona["prompt"]
        system_prompt = "\n\n".join(part for part in (persona_prompt, style_guidance, instructions) if part)

    started = time.time()
    selected_provider = BUSINESS_PROVIDER_ID if business else provider_id
    result = await asyncio.wait_for(
        context.llm_generate(
            chat_provider_id=selected_provider,
            model="MiniMax-M3",
            prompt=prompt,
            system_prompt=system_prompt,
            request_max_retries=1,
        ),
        timeout=30 if business else 20,
    )
    completion = result.raw_completion
    usage = getattr(completion, "usage", None)
    prompt_tokens = getattr(usage, "prompt_tokens", None)
    answer_tokens = getattr(usage, "completion_tokens", None)
    if business and getattr(completion, "model", None) == "MiniMax-M3" and all(
            type(value) is int and value >= 0 for value in (prompt_tokens, answer_tokens)):
        cached = getattr(getattr(usage, "prompt_tokens_details", None), "cached_tokens", 0)
        if type(cached) is not int or not 0 <= cached <= prompt_tokens:
            cached = 0
        try:
            await asyncio.wait_for(context.get_db().insert_provider_stat(
                umo="sandbox_draft", provider_id=selected_provider, provider_model="MiniMax-M3",
                stats={"token_usage": {"input_other": prompt_tokens-cached, "input_cached": cached, "output": answer_tokens},
                       "start_time": started, "end_time": time.time()}), timeout=0.5)
        except Exception as error:
            logging.getLogger(__name__).warning("Business writer usage recording failed (%s)", type(error).__name__)
    if (result.role != "assistant" or result.is_chunk or result.tools_call_name or
            getattr(completion, "model", None) != "MiniMax-M3" or
            any(getattr(choice, "finish_reason", None) == "length"
                for choice in getattr(completion, "choices", []))):
        raise DraftError("invalid_draft_result")
    if any(type(value) is not int or value < 0 for value in (prompt_tokens, answer_tokens)):
        raise DraftError("draft_usage_unavailable")
    content = result.completion_text
    if not isinstance(content, str) or not content.strip() or len(content) > 16_384:
        raise DraftError("invalid_draft_result")
    return {
        "id": completion.id,
        "model": completion.model,
        "content": content,
        "usage": {
            "promptTokens": prompt_tokens,
            "completionTokens": answer_tokens,
            "totalTokens": prompt_tokens + answer_tokens,
        },
    }
