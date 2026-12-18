"""Use the same 384-d pooled BGE vectors for all dense retrieval strategies."""

import json
from pathlib import Path

import numpy as np
from fastembed import TextEmbedding

model = TextEmbedding(model_name="BAAI/bge-small-en-v1.5", threads=3)
for file in ("questions", "documents"):
    texts = json.loads(Path(file + ".json").read_text())
    values = list(texts.values())
    vectors = {}
    for start in range(0, len(values), 16):
        parts = []
        ids = []
        for i, text in enumerate(values[start : start + 16], start):
            for j in range(0, len(text), 1400):
                parts.append(text[j : j + 1400])
                ids.append(i)
        matrix = np.stack(list(model.embed(parts, batch_size=16)))
        for i in sorted(set(ids)):
            vec = matrix[np.array(ids) == i].mean(axis=0)
            vectors[list(texts)[i]] = (vec / np.linalg.norm(vec)).tolist()
        if not start % 160:
            print(file, start, flush=True)
    Path(file + ".vec.json").write_text(json.dumps(vectors))
