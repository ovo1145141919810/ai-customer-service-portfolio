from copy import deepcopy

BUSINESS_PROVIDER_ID = "sandbox-minimax-business"


def business_provider_settings(fast_provider):
    if fast_provider.get("model") != "MiniMax-M3":
        raise ValueError("sandbox_draft_model_not_supported")
    provider = deepcopy(fast_provider)
    extra = provider.get("custom_extra_body", {})
    extra.pop("max_tokens", None)
    provider.update(id=BUSINESS_PROVIDER_ID, timeout=30, custom_extra_body={
        **extra, "max_completion_tokens": 4096, "thinking": {"type": "adaptive"}, "reasoning_split": True})
    return provider


def draft_provider_settings(provider, provider_sources):
    if provider.get("model") != "MiniMax-M3":
        raise ValueError("sandbox_draft_model_not_supported")
    source_id = provider.get("provider_source_id")
    source = next((item for item in provider_sources if source_id and item.get("id") == source_id), {})
    extra_body = provider.get("custom_extra_body", source.get("custom_extra_body", {}))
    return {**provider, "custom_extra_body": {
        **extra_body, "max_completion_tokens": 2048, "thinking": {"type": "disabled"}}}
