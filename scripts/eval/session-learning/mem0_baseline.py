"""Optional open-source Mem0 comparison. Keep retrieval and ingestion separate."""

import json
import os
import sys
from pathlib import Path

from mem0 import Memory

mode, arm = sys.argv[1:]
assert arm in ("mem0", "mem0_raw") and mode in ("write", "read")
port = int(os.environ["NEMOTRON_PORT"])
memory = Memory.from_config(
    {
        "llm": {
            "provider": "openai",
            "config": {
                "model": "nemotron",
                "temperature": 0,
                "api_key": "local",
                "openai_base_url": f"http://127.0.0.1:{port}/v1",
            },
        },
        "embedder": {
            "provider": "fastembed",
            "config": {
                "model": "BAAI/bge-small-en-v1.5",
                "embedding_dims": 384,
            },
        },
        "vector_store": {
            "provider": "qdrant",
            "config": {
                "path": str(Path(arm).resolve()),
                "on_disk": True,
                "embedding_model_dims": 384,
            },
        },
        "history_db_path": str(Path(arm + ".db").resolve()),
    }
)
results = {}
for case in json.load(sys.stdin):
    project = case["project"]
    if mode == "write":
        results[project] = [
            memory.add(text, user_id=project, infer=arm == "mem0")["results"]
            for text in case["records"]
        ]
    else:
        results[project] = {}
        for query in case["queries"]:
            hits = memory.search(query, filters={"user_id": project}, top_k=3)[
                "results"
            ]
            results[project][query] = [
                h["memory"] for h in sorted(hits, key=lambda h: h["created_at"])
            ]
Path(f"{arm}-{mode}.json").write_text(json.dumps(results, indent=2) + "\n")
