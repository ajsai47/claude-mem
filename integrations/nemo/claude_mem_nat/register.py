"""Native NeMo memory provider. The host supplies identity, never the model."""
import asyncio
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess

from nat.plugin_api import MemoryBaseConfig, MemoryEditor, register_memory
from nat.memory.models import MemoryItem


class ClaudeMemConfig(MemoryBaseConfig, name="claude_mem"):
    data_dir: Path = Path.home() / ".claude-mem-nat"
    project: str
    decision_context: bool = False


def required(value, field):
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"Missing {field}")
    return value


class ClaudeMem(MemoryEditor):
    def __init__(self, config: ClaudeMemConfig):
        self.root = config.data_dir.expanduser().resolve()
        self.project = required(config.project, "project")
        self.decision_context = config.decision_context
        self.bun = shutil.which("bun")
        self.bridge = Path(__file__).with_name("bridge.js").resolve()
        if not self.bun or not self.bridge.is_file():
            raise RuntimeError("Install Bun and build the Claude-Mem bridge (sh build.sh)")

    def _run(self, user_id, op, **params):
        scope = json.dumps([self.project, required(user_id, "user_id")]).encode()
        key = hashlib.sha256(scope).hexdigest()
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
        directory = self.root / key
        # Serialize process startup and user-wide deletion across clients.
        with (self.root / (key + ".lock")).open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if op == "delete":
                if directory.exists():
                    shutil.rmtree(directory)
                return []
            directory.mkdir(mode=0o700, exist_ok=True)
            data = json.dumps(dict(op=op, **params), allow_nan=False).encode()
            if len(data) > 4_000_000:
                raise ValueError("Request exceeds 4 MB")
            result = subprocess.run(
                [self.bun, str(self.bridge)], input=data, cwd=directory,
                env={"HOME": str(directory), "CLAUDE_MEM_DATA_DIR": str(directory),
                     "PATH": os.defpath}, capture_output=True, timeout=30,
            )
            if result.returncode:
                raise RuntimeError(f"Claude-Mem {op} failed (exit {result.returncode})")
            return json.loads(result.stdout)

    async def add_items(self, items: list[MemoryItem]) -> None:
        if not items:
            return
        user = items[0].user_id
        rows = []
        for item in items:
            if item.user_id != user:
                raise ValueError("Each batch must belong to one user")
            text = item.memory or "\n".join(
                required(m.get("role"), "role") + ": " + required(m.get("content"), "content")
                for m in item.conversation or []
            )
            rows.append(dict(text=required(text, "memory").strip(), tags=item.tags,
                             metadata=item.metadata))
        await asyncio.to_thread(self._run, user, "add", items=rows)

    async def search(self, query: str, top_k: int = 5, *, user_id: str) -> list[MemoryItem]:
        if type(top_k) is not int or not 1 <= top_k <= 100:
            raise ValueError("top_k must be between 1 and 100")
        rows = await asyncio.to_thread(self._run, user_id, "search",
                                       query=required(query, "query"), limit=top_k,
                                       decisionContext=self.decision_context)
        return [MemoryItem(user_id=user_id, **row) for row in rows]

    async def remove_items(self, *, user_id: str) -> None:
        await asyncio.to_thread(self._run, user_id, "delete")


@register_memory(config_type=ClaudeMemConfig)
async def build_memory(config: ClaudeMemConfig, builder):
    yield ClaudeMem(config)
