"""Offline contract tests for the AstrBot bridge. No AstrBot installation is needed."""

import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

from plugins.sandbox_draft.draft import DraftError, generate_draft, parse_draft_request
from plugins.sandbox_draft.language_preference import parse_preference
from plugins.sandbox_draft.provider_settings import business_provider_settings


def completion():
    raw = SimpleNamespace(id="demo-result", model="MiniMax-M3", choices=[],
                          usage=SimpleNamespace(prompt_tokens=10, completion_tokens=4))
    return SimpleNamespace(role="assistant", is_chunk=False, tools_call_name=[],
                           completion_text="Draft for review", raw_completion=raw)


class BridgeTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.result = completion()
        self.provider = SimpleNamespace(llm_generate=AsyncMock(return_value=self.result))
        self.payload = {"prompt": "Which item did you suggest?", "system": "Use the catalogue."}

    async def generate(self):
        return await generate_draft(self.provider, "example", "demo", self.payload,
                                    persona_prompt="Sample persona", style_guidance="Short sentences")

    def test_rejects_arbitrary_provider_options(self):
        with self.assertRaises(DraftError):
            parse_draft_request({**self.payload, "provider": "other"})

    async def test_returns_only_a_complete_draft_with_usage(self):
        response = await self.generate()
        self.assertEqual(response["content"], "Draft for review")
        self.assertEqual(response["usage"]["totalTokens"], 14)
        self.assertEqual(self.provider.llm_generate.await_count, 1)
        self.assertEqual(self.provider.llm_generate.await_args.kwargs["system_prompt"],
                         "Sample persona\n\nShort sentences\n\nUse the catalogue.")

    async def test_rejects_truncated_draft(self):
        self.result.raw_completion.choices = [SimpleNamespace(finish_reason="length")]
        with self.assertRaises(DraftError):
            await self.generate()

    async def test_rejects_unexpected_tool_calls(self):
        self.result.tools_call_name = ["unexpected"]
        with self.assertRaises(DraftError):
            await self.generate()

    async def test_rejects_missing_usage(self):
        self.result.raw_completion.usage = None
        with self.assertRaisesRegex(DraftError, "draft_usage_unavailable"):
            await self.generate()

    def test_provider_override_does_not_mutate_the_original(self):
        original = {"model": "MiniMax-M3", "custom_extra_body": {"max_tokens": 10}}
        business = business_provider_settings(original)
        self.assertEqual(original["custom_extra_body"], {"max_tokens": 10})
        self.assertNotIn("max_tokens", business["custom_extra_body"])


class PreferenceTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime.now(timezone.utc)
        self.request = {"conversationId": "demo", "requestId": str(uuid4()),
                        "occurredAt": self.now.isoformat(), "locale": "ms"}

    def test_binds_language_to_one_conversation(self):
        self.assertEqual(parse_preference(self.request, "demo")[2], "ms")
        with self.assertRaises(PermissionError):
            parse_preference(self.request, "another")

    def test_ignores_stale_preference_request(self):
        self.request["occurredAt"] = (self.now - timedelta(minutes=10)).isoformat()
        with self.assertRaisesRegex(ValueError, "expired"):
            parse_preference(self.request, "demo")
