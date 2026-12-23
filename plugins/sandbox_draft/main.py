import asyncio
import os
import json
import re
import secrets
import hashlib
import math
from pathlib import Path

from aiohttp import web
from astrbot.api import AstrBotConfig
from astrbot.api.star import Context, Star, register

from .draft import DraftError, generate_draft, parse_draft_request
from .employee_style import StaffStyleLearning
from .customer_learning import CustomerLearning
from .language_preference import LanguagePreference, parse_preference
from .provider_settings import BUSINESS_PROVIDER_ID

_BRIDGE_HASH = hashlib.sha256(b"\0".join(
    (Path(__file__).parent / name).read_bytes()
    for name in ("main.py", "draft.py", "employee_style.py", "provider_settings.py", "customer_learning.py")
)).hexdigest()


def _hash(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _provider_capabilities(config):
    if config.get("model") != "MiniMax-M3":
        raise DraftError("draft_model_changed")
    keys = ("temperature", "top_p", "max_tokens", "max_completion_tokens", "frequency_penalty",
            "presence_penalty", "seed", "thinking", "reasoning_effort", "reasoning_split")
    extra = config.get("custom_extra_body", {})
    if not isinstance(extra, dict) or set(extra) - set(keys):
        raise DraftError("draft_capabilities_unbound")
    public = {}
    for key, value in extra.items():
        if key == "thinking":
            if (not isinstance(value, dict) or set(value) - {"type", "budget_tokens"} or
                    value.get("type") not in ("enabled", "disabled", "adaptive") or
                    "budget_tokens" in value and (type(value["budget_tokens"]) is not int or value["budget_tokens"] < 0)):
                raise DraftError("draft_capabilities_unbound")
        elif key == "reasoning_effort":
            if value not in ("none", "minimal", "low", "medium", "high", "xhigh"):
                raise DraftError("draft_capabilities_unbound")
        elif key == "reasoning_split":
            if type(value) is not bool:
                raise DraftError("draft_capabilities_unbound")
        elif type(value) not in (int, float) or not math.isfinite(value):
            raise DraftError("draft_capabilities_unbound")
        public[key] = value
    return public


@register("sandbox_draft", "Portfolio", "Sandbox draft bridge", "0.1.0")
class SandboxDraftPlugin(Star):
    def __init__(self, context: Context, config: AstrBotConfig):
        super().__init__(context)
        self.config = config
        self.runner = None
        self.authorization = b""
        self.language_preference = LanguagePreference()
        self.staff_style_learning = StaffStyleLearning()
        self.memory_test_conversation = None
        self.customer_learning = None

    async def initialize(self):
        token = os.environ.get("SANDBOX_ASTRBOT_DRAFT_TOKEN", "")
        if not re.fullmatch(r"[A-Za-z0-9_-]{32,128}", token):
            raise RuntimeError("sandbox_draft_token_not_configured")
        if not self.config["provider_id"].strip() or not self.config["persona_id"].strip():
            raise RuntimeError("sandbox_draft_provider_or_persona_not_configured")
        self.authorization = ("Bearer " + token).encode()
        application = web.Application(client_max_size=96 * 1024)
        application.router.add_post("/internal/v1/draft", self.draft)
        application.router.add_get("/internal/v1/draft-inputs", self.inputs)
        application.router.add_post("/internal/v1/language-preference", self.preference)
        application.router.add_post("/internal/v1/style-sample", self.style_sample)
        application.router.add_post("/internal/v1/customer-context", self.customer_context)
        application.router.add_post("/internal/v1/delivery-learning", self.delivery_learning)
        application.router.add_get("/internal/v1/plugin-status", self.plugin_status)
        from astrbot.core.utils.astrbot_path import get_astrbot_data_path
        self.customer_learning = CustomerLearning(self.context, Path(get_astrbot_data_path()) / "plugin_data" / "sandbox_draft")
        self.customer_learning.start()
        self.runner = web.AppRunner(application, access_log=None, handler_cancellation=True)
        try:
            await self.runner.setup()
            await web.TCPSite(self.runner, "127.0.0.1", 8085).start()
        except Exception:
            await self.terminate()
            raise

    async def terminate(self):
        if getattr(self, "customer_learning", None) is not None:
            await self.customer_learning.close()
        if self.runner is not None:
            await self.runner.cleanup()
            self.runner = None

    async def customer_context(self, request):
        return await self.customer_event(request, "user")

    async def delivery_learning(self, request):
        return await self.customer_event(request, "assistant")

    async def customer_event(self, request, role):
        if not self.authorization or not secrets.compare_digest(request.headers.get("Authorization", "").encode(), self.authorization):
            return web.json_response({"error": "unauthorized"}, status=401)
        try:
            payload = await request.json()
            if not isinstance(payload, dict) or payload.get("role") != role:
                raise ValueError("invalid_event_role")
            return web.json_response(await asyncio.wait_for(self.customer_learning.ingest(payload), timeout=3.5))
        except (ValueError, TypeError, KeyError, AttributeError):
            return web.json_response({"error": "invalid_plugin_event"}, status=400)
        except Exception:
            return web.json_response({"error": "plugin_event_pending"}, status=503)

    async def plugin_status(self, request):
        if not self.authorization or not secrets.compare_digest(request.headers.get("Authorization", "").encode(), self.authorization):
            return web.json_response({"error": "unauthorized"}, status=401)
        return web.json_response(self.customer_learning.status())

    async def draft(self, request):
        if not self.authorization or not secrets.compare_digest(
            request.headers.get("Authorization", "").encode(), self.authorization
        ):
            return web.json_response({"error": "unauthorized"}, status=401)
        try:
            payload = await request.json()
            parse_draft_request(payload)
        except (ValueError, UnicodeError):
            return web.json_response({"error": "invalid_draft_request"}, status=400)
        try:
            style = ""
            store = self.self_learning_store()
            if store is not None:
                try:
                    style = await asyncio.wait_for(self.staff_style_learning.guidance(store), timeout=0.5)
                except Exception:
                    style = ""
            expected = request.headers.get("x-sandbox-expected-draft-inputs-sha256")
            binding = self.input_binding(style) if expected or payload.get("purpose") == "business_reply" else None
            if expected and (not re.fullmatch(r"[a-f0-9]{64}", expected) or
                             not secrets.compare_digest(expected, binding["draftInputsDigest"])):
                return web.json_response({"error": "draft_inputs_changed"}, status=409)
            result = await asyncio.wait_for(
                generate_draft(self.context, self.config["provider_id"], self.config["persona_id"], payload, style,
                               **({"persona_prompt": binding.pop("personaPrompt")} if binding else {})),
                timeout=32 if payload.get("purpose") == "business_reply" else 22,
            )
            if binding and self.input_binding(style)["draftInputsDigest"] != binding["draftInputsDigest"]:
                return web.json_response({"error": "draft_inputs_changed"}, status=409)
        except TimeoutError:
            return web.json_response({"error": "draft_timeout"}, status=504)
        except DraftError:
            return web.json_response({"error": "invalid_draft_result"}, status=502)
        except Exception as error:
            status = 429 if getattr(error, "status_code", None) == 429 else 503
            return web.json_response({"error": "draft_provider_unavailable"}, status=status)
        return web.json_response(result, headers={"x-sandbox-draft-inputs-sha256": binding["draftInputsDigest"]} if binding else {})

    def input_binding(self, style):
        persona = self.context.persona_manager.get_persona_v3_by_id(self.config["persona_id"])
        if not persona or not isinstance(persona.get("prompt"), str) or not persona["prompt"].strip():
            raise DraftError("persona_not_configured")
        provider = self.context.get_provider_by_id(self.config["provider_id"])
        # Credentials and complete config objects never enter the receipt.
        public = _provider_capabilities(provider.provider_config)
        business = self.context.get_provider_by_id(BUSINESS_PROVIDER_ID)
        if any(provider.provider_config.get(key) != business.provider_config.get(key)
               for key in ("api_base", "key", "provider_source_id")):
            raise DraftError("business_writer_connection_changed")
        business_public = _provider_capabilities(business.provider_config)
        value = {"schemaVersion": 1, "personaHash": _hash(persona["prompt"]), "styleHash": _hash(style),
                 "providerId": self.config["provider_id"], "model": "MiniMax-M3",
                 "capabilities": public, "bridgeCodeHash": _BRIDGE_HASH,
                 "businessWriter": {"providerId": BUSINESS_PROVIDER_ID, "model": "MiniMax-M3", "capabilities": business_public}}
        digest = _hash(json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")))
        return {**value, "draftInputsDigest": digest, "personaPrompt": persona["prompt"]}

    async def inputs(self, request):
        if not self.authorization or not secrets.compare_digest(
                request.headers.get("Authorization", "").encode(), self.authorization):
            return web.json_response({"error": "unauthorized"}, status=401)
        try:
            style = ""
            store = self.self_learning_store()
            if store is not None:
                style = await asyncio.wait_for(self.staff_style_learning.guidance(store), timeout=0.5)
            binding = self.input_binding(style)
            del binding["personaPrompt"]
            return web.json_response(binding)
        except Exception:
            return web.json_response({"error": "draft_inputs_unavailable"}, status=503)

    def self_learning_store(self):
        star = self.context.get_registered_star("astrbot_plugin_self_learning")
        return getattr(getattr(star, "star_cls", None), "db_manager", None)

    async def style_sample(self, request):
        if not self.authorization or not secrets.compare_digest(
            request.headers.get("Authorization", "").encode(), self.authorization
        ):
            return web.json_response({"error": "unauthorized"}, status=401)
        store = self.self_learning_store()
        if store is None:
            return web.json_response({"error": "learning_unavailable"}, status=503)
        try:
            review = await asyncio.wait_for(self.staff_style_learning.observe(store, await request.json()), timeout=4)
        except (ValueError, TypeError):
            return web.json_response({"error": "invalid_style_signal"}, status=400)
        except Exception:
            return web.json_response({"error": "learning_unavailable"}, status=503)
        if not review:
            return web.json_response({"error": "learning_unavailable"}, status=503)
        return web.json_response({"styleReviewId": review})

    async def preference(self, request):
        if not self.authorization or not secrets.compare_digest(
            request.headers.get("Authorization", "").encode(), self.authorization
        ):
            return web.json_response({"error": "unauthorized"}, status=401)
        try:
            payload = await request.json()
            request_id, occurred_at, locale = parse_preference(payload, self.memory_test_conversation)
        except PermissionError:
            return web.json_response({"error": "outside_memory_test"}, status=403)
        except (ValueError, TypeError, AttributeError):
            return web.json_response({"error": "invalid_preference"}, status=400)
        star = self.context.get_registered_star("astrbot_plugin_livingmemory")
        engine = getattr(getattr(getattr(star, "star_cls", None), "initializer", None), "memory_engine", None)
        if engine is None:
            return web.json_response({"error": "memory_unavailable"}, status=503)
        try:
            result = await asyncio.wait_for(self.language_preference.apply(
                engine, self.memory_test_conversation, request_id, occurred_at, locale), timeout=4)
        except Exception:
            return web.json_response({"error": "memory_unavailable"}, status=503)
        return web.json_response({"locale": result})
