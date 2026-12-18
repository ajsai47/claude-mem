"""Index the identical session strings using Mem0 OSS direct mode."""

import json
from pathlib import Path

from mem0 import Memory


def load(name):
    return json.loads(Path(name + ".json").read_text())


docs = load("documents")
queries = load("questions")
vectors = {
    text: vecs[key]
    for texts, vecs in [(docs, load("documents.vec")), (queries, load("questions.vec"))]
    for key, text in texts.items()
}


class Cached:
    def embed(self, text, *args, **kwargs):
        return vectors[text]


root = Path("mem0-index").resolve()
root.mkdir(exist_ok=False)
mem = Memory.from_config(
    {
        "embedder": {
            "provider": "fastembed",
            "config": {"model": "BAAI/bge-small-en-v1.5", "embedding_dims": 384},
        },
        "vector_store": {
            "provider": "qdrant",
            "config": {
                "path": str(root / "vectors"),
                "embedding_model_dims": 384,
                "on_disk": True,
            },
        },
        "llm": {
            "provider": "openai",
            "config": {
                "model": "local",
                "api_key": "local",
                "openai_base_url": "http://127.0.0.1:1/v1",
            },
        },
        "history_db_path": str(root / "history.db"),
    }
)
mem.embedding_model = Cached()
mapping = {}
for key, body in docs.items():
    (item,) = mem.add(body, user_id="pool", infer=False)["results"]
    mapping[item["id"]] = key
output = {}
for key, text in queries.items():
    hits = mem.search(text, filters={"user_id": "pool"}, top_k=10)["results"]
    output[key] = [mapping[x["id"]] for x in hits]
Path("mem0.json").write_text(json.dumps(output))
mem.vector_store.client.close()
