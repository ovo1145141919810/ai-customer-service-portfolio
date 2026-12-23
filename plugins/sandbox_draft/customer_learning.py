"""Customer-scoped ingestion into the installed memory and learning services."""

import asyncio
import hashlib
import json
import logging
import re
import sqlite3
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID

from .employee_style import StaffStyleLearning

log = logging.getLogger(__name__)
private_call = ContextVar("whatsapp_private_call", default=False)


def memory_statement(text):
    """Only a direct request to retain a fact may become a customer statement."""
    for sentence in re.split(r"(?<=[。！？!?；;\n])|(?<=\.)\s+", text):
        sentence = sentence.strip()
        command = re.match(
            r"(?:(?:请|麻烦)?(?:你)?(?:帮我|替我)?(?:记住|记一下)|"
            r"(?:please\s+)?remember\b|(?:tolong\s+|sila\s+)?ingat\b)", sentence, re.I)
        if not command or sentence.endswith(("?", "？")):
            continue
        fact = sentence[command.end():].strip(" \t，,：:。.!！；;")
        if not fact or re.match(r"^(?:的|了吗|吗|了没|什么|哪种|哪个|多少|tak\b|lagi\b|what\b|which\b)", fact, re.I):
            continue
        return sentence
    return ""


def validate_event(payload):
    required = {"schemaVersion", "accountId", "customerKey", "eventId", "role", "text", "occurredAt"}
    if not isinstance(payload, dict) or not required <= payload.keys() or payload.keys() - required - {"humanApproved", "locale"}:
        raise ValueError("invalid_plugin_event")
    if (type(payload["schemaVersion"]) is not int or payload["schemaVersion"] != 1
            or not isinstance(payload["accountId"], str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", payload["accountId"])
            or not isinstance(payload["customerKey"], str) or not re.fullmatch(r"[a-f0-9]{64}", payload["customerKey"])
            or payload["role"] not in ("user", "assistant")
            or not isinstance(payload["text"], str) or not 1 <= len(payload["text"].strip()) <= 4096):
        raise ValueError("invalid_plugin_event")
    UUID(payload["eventId"])
    if datetime.fromisoformat(payload["occurredAt"]).tzinfo is None:
        raise ValueError("invalid_event_time")
    if payload["role"] == "assistant":
        if type(payload.get("humanApproved")) is not bool or payload.get("locale") not in ("zh", "en", "ms"):
            raise ValueError("invalid_delivery_evidence")
    elif "humanApproved" in payload or "locale" in payload:
        raise ValueError("invalid_customer_event")
    return {**payload, "occurredAt": datetime.fromisoformat(payload["occurredAt"]).astimezone(timezone.utc).isoformat()}


class CustomerLearning:
    def __init__(self, context, data_dir):
        self.context = context
        Path(data_dir).mkdir(parents=True, exist_ok=True)
        self.path = Path(data_dir) / "customer_learning.db"
        with self.db() as conn:
            conn.execute("CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, event_key TEXT UNIQUE, scope TEXT, payload TEXT, digest TEXT, captured INTEGER DEFAULT 0, remembered INTEGER DEFAULT 0, staff_captured INTEGER DEFAULT 0, learned INTEGER DEFAULT 0, state TEXT DEFAULT 'pending', error TEXT, attempts INTEGER DEFAULT 0)")
            conn.execute("CREATE TABLE IF NOT EXISTS summaries (scope TEXT PRIMARY KEY, cursor INTEGER DEFAULT 0)")
            conn.execute("CREATE TABLE IF NOT EXISTS batches (event_key TEXT PRIMARY KEY, owner TEXT)")
            conn.execute("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY,value TEXT)")
            conn.execute("INSERT OR IGNORE INTO settings VALUES('enabled_at',?)", (datetime.now(timezone.utc).isoformat(),))
            self.enabled_at = conn.execute("SELECT value FROM settings WHERE key='enabled_at'").fetchone()[0]
        self.tasks, self.active, self.locks = set(), set(), {}
        self.style = StaffStyleLearning()
        self.recovery_task = None
        self.capacity = asyncio.Semaphore(2)

    @contextmanager
    def db(self):
        conn = sqlite3.connect(self.path, timeout=5)
        conn.row_factory = sqlite3.Row
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    @staticmethod
    def scope(payload):
        return "sandbox-whatsapp:PrivateMessage:" + hashlib.sha256(
            json.dumps([payload["accountId"], payload["customerKey"]], separators=(",", ":")).encode()).hexdigest()

    def plugin(self, name):
        star = self.context.get_registered_star(name)
        if not star or not getattr(star, "activated", True) or not getattr(star, "star_cls", None):
            raise RuntimeError("plugin_unavailable")
        return star.star_cls

    def schedule(self, key):
        if key in self.active:
            return
        self.active.add(key)
        task = asyncio.create_task(self.process(key))
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    async def recover(self):
        with self.db() as conn:
            keys = [row[0] for row in conn.execute("SELECT event_key FROM events WHERE state != 'done' AND attempts<3 ORDER BY id LIMIT 100")]
        for key in keys:
            self.schedule(key)

    def start(self):
        # Installed plugins log text excerpts even on success. Suppress only these calls.
        self.log_filter = lambda record: not private_call.get()
        self.loggers = [logging.getLogger(name) for name in ("astrbot", "astrbot.plugin.astrbot_plugin_livingmemory",
                        "astrbot.plugin.astrbot_plugin_self_learning")]
        for logger in self.loggers:
            logger.addFilter(self.log_filter)
        self.recovery_task = asyncio.create_task(self.recover_loop())

    async def recover_loop(self):
        while True:
            await asyncio.sleep(20)
            await self.recover()

    async def ingest(self, payload):
        payload = validate_event(payload)
        if datetime.fromisoformat(payload["occurredAt"]) < datetime.fromisoformat(self.enabled_at):
            return {"memoryContext": "", "duplicate": False, "ignored": "before_plugin_activation"}
        scope = self.scope(payload)
        key = scope + ":" + payload["role"] + ":" + payload["eventId"]
        body = json.dumps(payload, sort_keys=True, ensure_ascii=False)
        digest = hashlib.sha256(body.encode()).hexdigest()
        with self.db() as conn:
            previous = conn.execute("SELECT digest,state,payload FROM events WHERE event_key=?", (key,)).fetchone()
            if previous and previous["digest"] != digest and validate_event(json.loads(previous["payload"])) != payload:
                raise ValueError("conflicting_plugin_event")
            conn.execute("INSERT OR IGNORE INTO events(event_key,scope,payload,digest) VALUES(?,?,?,?)", (key, scope, body, digest))
        if not previous or previous["state"] != "done":
            self.schedule(key)
        memory = style = ""
        if payload["role"] == "user":
            token = private_call.set(True)
            try:
                memory = await self.recall(payload, payload["text"])
            finally:
                private_call.reset(token)
            try:
                store = self.plugin("astrbot_plugin_self_learning").db_manager
                style = await asyncio.wait_for(self.style.approved_expressions(store), timeout=0.5)
            except Exception as error:
                log.warning("WhatsApp style lookup unavailable (%s)", type(error).__name__)
        return {"memoryContext": memory, "styleContext": style, "duplicate": previous is not None}

    async def recall(self, payload, query):
        scope = self.scope(payload)
        engine = self.plugin("astrbot_plugin_livingmemory").initializer.memory_engine
        hits = await engine.search_memories(query[:500], k=8, session_id=scope, persona_id="sandbox")
        notes = []
        for hit in hits:
            metadata = hit.metadata or {}
            if (metadata.get("session_id") == scope and metadata.get("persona_id") == "sandbox"
                    and metadata.get("account_id") == payload["accountId"] and metadata.get("customer_key") == payload["customerKey"]
                    and metadata.get("source_event_id") != scope + ":user:" + payload["eventId"]
                    and metadata.get("source") in ("sandbox_whatsapp_statement", "sandbox_whatsapp_summary")):
                text = getattr(hit, "text", None) or getattr(hit, "content", "")
                if metadata["source"] == "sandbox_whatsapp_statement":
                    text = memory_statement(text)
                if text:
                    notes.append(text[:1200])
        return "\n".join(notes)[:6000]

    def update(self, key, **values):
        with self.db() as conn:
            conn.execute("UPDATE events SET " + ",".join(name + "=?" for name in values) + " WHERE event_key=?", (*values.values(), key))

    async def process(self, key):
        token = private_call.set(True)
        try:
            with self.db() as conn:
                row = dict(conn.execute("SELECT * FROM events WHERE event_key=?", (key,)).fetchone())
            self.update(key, attempts=row["attempts"] + 1)
            payload, scope = json.loads(row["payload"]), row["scope"]
            async with self.locks.setdefault(scope, asyncio.Lock()), self.capacity:
                initializer = self.plugin("astrbot_plugin_livingmemory").initializer
                manager, engine = initializer.conversation_manager, initializer.memory_engine
                metadata = {"source_event_id": key, "account_id": payload["accountId"], "customer_key": payload["customerKey"]}
                if not row["captured"]:
                    messages = await manager.get_messages(scope, limit=1000)
                    if not any(m.metadata.get("source_event_id") == key for m in messages):
                        await manager.add_message(session_id=scope, role=payload["role"], content=payload["text"],
                            sender_id=payload["customerKey"] if payload["role"] == "user" else "sandbox-staff" if payload["humanApproved"] else "sandbox-ai",
                            sender_name="Customer" if payload["role"] == "user" else "Staff" if payload["humanApproved"] else "Assistant",
                            platform="whatsapp", metadata=metadata, timestamp=datetime.fromisoformat(payload["occurredAt"]).timestamp())
                    self.update(key, captured=1)
                statement = memory_statement(payload["text"]) if payload["role"] == "user" else ""
                if statement and not row["remembered"]:
                    if not await self.already_saved(engine, scope, key):
                        await engine.add_memory(statement, session_id=scope, persona_id="sandbox", importance=0.8,
                            visibility="private", disclosed=True, metadata={**metadata, "source": "sandbox_whatsapp_statement"})
                    self.update(key, remembered=1)
                if payload["role"] == "assistant" and payload["humanApproved"] and not row["learned"]:
                    staff = self.plugin("astrbot_plugin_self_learning")
                    if not row["staff_captured"]:
                        recent = await staff.db_manager.get_recent_raw_messages("sandbox-whatsapp", limit=200)
                        saved = any(m.get("message_id") == payload["eventId"] for m in recent)
                        saved = saved or await staff.message_collector.collect_message({"sender_id": "sandbox-confirmed-staff", "sender_name": "Confirmed staff",
                            "group_id": "sandbox-whatsapp", "message": payload["text"], "message_id": payload["eventId"],
                            "platform": "whatsapp", "timestamp": datetime.fromisoformat(payload["occurredAt"]).timestamp()})
                        if not saved:
                            raise RuntimeError("staff_capture_failed")
                        self.update(key, staff_captured=1)
                    await self.style.observe_reply(staff, payload)
                    self.update(key, learned=1)
                if payload["role"] == "user":
                    await self.summarize(initializer, payload, scope, key)
                self.update(key, state="done", error=None)
        except Exception as error:
            self.update(key, state="pending", error=type(error).__name__)
            log.warning("WhatsApp plugin processing pending (%s)", type(error).__name__)
        finally:
            private_call.reset(token)
            self.active.discard(key)

    async def already_saved(self, engine, scope, source):
        recent = await engine.list_memories_page(session_id=scope, page_size=100)
        for item in recent["items"]:
            metadata = item["metadata"]
            if (json.loads(metadata) if isinstance(metadata, str) else metadata).get("source_event_id") == source:
                return True
        return False

    async def summarize(self, initializer, payload, scope, key):
        with self.db() as conn:
            keys = {r[0] for r in conn.execute("SELECT event_key FROM batches WHERE owner=?", (key,))}
            if not keys:
                keys = {r[0] for r in conn.execute("""SELECT event_key FROM events
                    WHERE scope=? AND captured=1 AND json_extract(payload,'$.role')='user'
                    AND event_key NOT IN (SELECT event_key FROM batches) ORDER BY id LIMIT 3""", (scope,))}
                if len(keys) < 3:
                    return
                conn.executemany("INSERT INTO batches VALUES(?,?)", [(member, key) for member in keys])
        summary_id = "summary:" + key
        if await self.already_saved(initializer.memory_engine, scope, summary_id):
            return
        messages = [m for m in await initializer.conversation_manager.get_messages(scope, limit=1000, use_cache=False)
                    if m.role == "user" and m.metadata.get("source_event_id") in keys]
        if len(messages) != 3:
            raise RuntimeError("summary_messages_unavailable")
        content, metadata, importance = await asyncio.wait_for(
            initializer.memory_processor.process_conversation(messages, is_group_chat=False, persona_id="sandbox"), timeout=65)
        await initializer.memory_engine.add_memory(content, session_id=scope, persona_id="sandbox", importance=importance,
            visibility="private", disclosed=True, metadata={**metadata, "account_id": payload["accountId"],
                "customer_key": payload["customerKey"], "source": "sandbox_whatsapp_summary", "source_event_id": summary_id})
        with self.db() as conn:
            conn.execute("INSERT OR IGNORE INTO summaries(scope) VALUES(?)", (summary_id,))

    async def drain(self):
        while self.tasks:
            await asyncio.gather(*list(self.tasks))

    async def close(self):
        if self.recovery_task:
            self.recovery_task.cancel()
            await asyncio.gather(self.recovery_task, return_exceptions=True)
        for task in list(self.tasks):
            task.cancel()
        await asyncio.gather(*list(self.tasks), return_exceptions=True)
        for logger in getattr(self, "loggers", []):
            logger.removeFilter(self.log_filter)

    def status(self):
        with self.db() as conn:
            return {"events": conn.execute("SELECT count(*) FROM events").fetchone()[0],
                    "pending": conn.execute("SELECT count(*) FROM events WHERE state!='done'").fetchone()[0],
                    "summaries": conn.execute("SELECT count(*) FROM summaries").fetchone()[0], "active": len(self.tasks),
                    "enabledAt": self.enabled_at}
