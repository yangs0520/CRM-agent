"""JSON-file workspace: the agent's persistence layer (no database required)."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Iterable, TypeVar

from pydantic import BaseModel

from .models import AgentConfig, AgentState, Customer, FeedbackEvent, Inquiry, Purchase, Vehicle
from .vectorbook import VectorBook

T = TypeVar("T", bound=BaseModel)


def _atomic_write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


# Settings owned by the admin screen (`crm-agent admin`). Agents read them from disk
# before pricing and never write their in-memory copy back over a newer change.
ADMIN_SETTINGS: tuple[str, ...] = ("offer_markup",)


class Workspace:
    FILES = {
        "customers": "customers.json",
        "vehicles": "vehicles.json",
        "inquiries": "inquiries.json",
        "purchases": "purchases.json",
        "feedback": "feedback.jsonl",
        "state": "state.json",
        "config": "config.json",
        "outbox": "outbox.jsonl",
        "vectorbook": "vectorbook.json",
        "admin_log": "admin_log.jsonl",  # audit trail of admin-screen changes (kept on reset)
    }

    def __init__(self, root: Path | str) -> None:
        self.root = Path(root)

    def path(self, name: str) -> Path:
        return self.root / self.FILES[name]

    @property
    def outbox_path(self) -> Path:
        return self.path("outbox")

    def exists(self) -> bool:
        return self.path("customers").exists() and self.path("vehicles").exists()

    def init(self, config: AgentConfig | None = None, *, overwrite: bool = False) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        for key in ("customers", "vehicles", "inquiries", "purchases"):
            p = self.path(key)
            if overwrite or not p.exists():
                _atomic_write(p, "[]\n")
        for key in ("feedback", "outbox"):
            p = self.path(key)
            if overwrite or not p.exists():
                _atomic_write(p, "")
        if overwrite or not self.path("config").exists():
            self.save_config(config or AgentConfig())
        if overwrite or not self.path("state").exists():
            self.save_state(AgentState())
        if overwrite and self.path("vectorbook").exists():
            self.path("vectorbook").unlink()  # the book indexes the records being reset

    # ---------------------------------------------------------------- generic
    def _load_list(self, key: str, model: type[T]) -> list[T]:
        p = self.path(key)
        if not p.exists():
            return []
        raw = json.loads(p.read_text(encoding="utf-8") or "[]")
        return [model.model_validate(item) for item in raw]

    def _save_list(self, key: str, items: Iterable[BaseModel]) -> None:
        data = [it.model_dump(mode="json") for it in items]
        _atomic_write(self.path(key), json.dumps(data, ensure_ascii=False, indent=2) + "\n")

    # ---------------------------------------------------------------- records
    def load_customers(self) -> list[Customer]:
        return self._load_list("customers", Customer)

    def save_customers(self, items: Iterable[Customer]) -> None:
        self._save_list("customers", items)

    def load_vehicles(self) -> list[Vehicle]:
        return self._load_list("vehicles", Vehicle)

    def save_vehicles(self, items: Iterable[Vehicle]) -> None:
        self._save_list("vehicles", items)

    def load_inquiries(self) -> list[Inquiry]:
        return self._load_list("inquiries", Inquiry)

    def save_inquiries(self, items: Iterable[Inquiry]) -> None:
        self._save_list("inquiries", items)

    def load_purchases(self) -> list[Purchase]:
        return self._load_list("purchases", Purchase)

    def save_purchases(self, items: Iterable[Purchase]) -> None:
        self._save_list("purchases", items)

    def load_feedback(self) -> list[FeedbackEvent]:
        p = self.path("feedback")
        if not p.exists():
            return []
        out: list[FeedbackEvent] = []
        for line in p.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line:
                out.append(FeedbackEvent.model_validate_json(line))
        return out

    def append_feedback(self, event: FeedbackEvent) -> None:
        p = self.path("feedback")
        p.parent.mkdir(parents=True, exist_ok=True)
        with p.open("a", encoding="utf-8") as fh:
            fh.write(event.model_dump_json() + "\n")

    def save_feedback(self, events: Iterable[FeedbackEvent]) -> None:
        _atomic_write(self.path("feedback"), "".join(e.model_dump_json() + "\n" for e in events))

    # ---------------------------------------------------------------- state
    def load_state(self) -> AgentState:
        p = self.path("state")
        if not p.exists():
            return AgentState()
        return AgentState.model_validate_json(p.read_text(encoding="utf-8"))

    def save_state(self, state: AgentState) -> None:
        _atomic_write(self.path("state"), state.model_dump_json(indent=2) + "\n")

    def load_config(self) -> AgentConfig:
        p = self.path("config")
        if not p.exists():
            return AgentConfig()
        return AgentConfig.model_validate_json(p.read_text(encoding="utf-8"))

    def save_config(self, config: AgentConfig, *, keep_admin_settings: bool = False) -> None:
        if keep_admin_settings and self.path("config").exists():
            current = self.load_config()
            config = config.model_copy(update={k: getattr(current, k) for k in ADMIN_SETTINGS})
        _atomic_write(self.path("config"), config.model_dump_json(indent=2) + "\n")

    def append_admin_log(self, entry: dict) -> None:
        p = self.path("admin_log")
        p.parent.mkdir(parents=True, exist_ok=True)
        with p.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(entry, ensure_ascii=False) + "\n")

    def read_admin_log(self, limit: int = 50) -> list[dict]:
        """Newest first."""
        p = self.path("admin_log")
        if not p.exists():
            return []
        rows = [json.loads(line) for line in p.read_text(encoding="utf-8").splitlines() if line.strip()]
        return rows[::-1][:limit]

    def load_vectorbook(self) -> VectorBook | None:
        p = self.path("vectorbook")
        if not p.exists():
            return None
        return VectorBook.model_validate_json(p.read_text(encoding="utf-8"))

    def save_vectorbook(self, book: VectorBook) -> None:
        _atomic_write(self.path("vectorbook"), book.model_dump_json() + "\n")

    def read_outbox(self) -> list[dict]:
        p = self.outbox_path
        if not p.exists():
            return []
        return [json.loads(line) for line in p.read_text(encoding="utf-8").splitlines() if line.strip()]


__all__ = ["ADMIN_SETTINGS", "Workspace"]
