import asyncio
from datetime import datetime, timezone
from uuid import UUID

_LANGUAGES = {"zh": "Chinese", "en": "English", "ms": "Malay"}
_SOURCE = "sandbox_whatsapp_language_preference"


def parse_preference(payload, allowed_conversation):
    if not isinstance(payload, dict) or set(payload) != {"conversationId", "requestId", "occurredAt", "locale"}:
        raise ValueError("invalid_preference")
    if not allowed_conversation or payload["conversationId"] != allowed_conversation:
        raise PermissionError("outside_memory_test")
    request_id = str(UUID(payload["requestId"]))
    occurred = datetime.fromisoformat(payload["occurredAt"])
    if occurred.tzinfo is None or abs((datetime.now(timezone.utc) - occurred).total_seconds()) > 125:
        raise ValueError("preference_request_expired")
    locale = payload["locale"]
    if locale is not None and (not isinstance(locale, str) or locale not in _LANGUAGES):
        raise ValueError("invalid_reply_language")
    return request_id, occurred.astimezone(timezone.utc).isoformat(), locale


class LanguagePreference:
    def __init__(self):
        self.lock = asyncio.Lock()

    async def apply(self, engine, conversation_id, request_id, occurred_at, locale):
        scope = f"sandbox-whatsapp:PrivateMessage:{conversation_id}"
        async with self.lock:
            matches = await engine.search_memories("WhatsApp response language preference", k=10,
                                                  session_id=scope, persona_id="sandbox")
            records = [hit for hit in matches if hit.metadata.get("source") == _SOURCE
                       and hit.metadata.get("session_id") == scope and hit.metadata.get("persona_id") == "sandbox"
                       and hit.metadata.get("preferred_language") in _LANGUAGES
                       and isinstance(hit.metadata.get("preference_occurred_at"), str)]
            latest = max(records, key=lambda hit: hit.metadata["preference_occurred_at"], default=None)
            if latest and (locale is None or occurred_at <= latest.metadata["preference_occurred_at"]):
                return latest.metadata["preferred_language"]
            if locale is None:
                return None
            await engine.add_memory(f"WhatsApp response language preference: {_LANGUAGES[locale]}.",
                                    session_id=scope, persona_id="sandbox", importance=0.9,
                                    visibility="private", disclosed=True,
                                    metadata={"source":_SOURCE,"preferred_language":locale,
                                              "preference_occurred_at":occurred_at,"request_id":request_id})
            for record in records:
                await engine.delete_memory(record.doc_id)
            return locale
