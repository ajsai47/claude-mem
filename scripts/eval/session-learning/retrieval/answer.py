"""Blind generation. The scorer, and only the scorer, reads labels."""

import json
import sys
import urllib.request
from pathlib import Path


def read(name):
    return json.loads(Path(name + ".json").read_text())


queries = read("questions")
docs = read("documents")
ranks = {name: read(name) for name in ("sqlite", "mem0", "zep", "rrf", "cmem")}
if Path("previous.json").exists():
    ranks["previous"] = read("previous")
brief = read("brief")
decision = read("decision")
previous = read("previous_decision") if Path("previous_decision.json").exists() else None
port = int(sys.argv[1])
out = Path("generation.jsonl")
done = (
    {(x["id"], x["arm"]) for x in map(json.loads, out.read_text().splitlines())}
    if out.exists()
    else set()
)
with out.open("a") as f:
    for i, (key, query) in enumerate(queries.items()):
        contexts = {
            name: [docs[k] for k in sorted(r[key][:3])] for name, r in ranks.items()
        }
        contexts["cmem_brief"] = brief[key] or contexts["cmem"]
        contexts["cmem_context"] = decision[key] or contexts["cmem"]
        if previous is not None:
            contexts["previous_context"] = previous[key] or contexts["previous"]
        reuse = {}
        for arm, records in contexts.items():
            if (key, arm) in done:
                continue
            prompt = (
                "Use only the historical records below. A rejected proposal did not take effect. Return only the requested identifier or code, no punctuation or explanation. If absent return UNKNOWN.\n"
                + "\n".join(records)
                + "\n"
                + query
            )
            if prompt not in reuse:
                payload = {
                    "model": "nemotron",
                    "messages": [{"role": "user", "content": prompt}],
                    "temperature": 0,
                    "seed": 17,
                    "max_tokens": 32,
                    "chat_template_kwargs": {"enable_thinking": False},
                }
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}/v1/chat/completions",
                    json.dumps(payload).encode(),
                    {"Content-Type": "application/json"},
                )
                with urllib.request.urlopen(req, timeout=60) as response:
                    result = json.load(response)
                reuse[prompt] = (
                    arm,
                    result["choices"][0]["message"]["content"].strip(),
                    result["usage"]["prompt_tokens"],
                )
            origin, answer, tokens = reuse[prompt]
            f.write(
                json.dumps(
                    {"id": key, "arm": arm, "origin": origin, "answer": answer, "tokens": tokens}
                )
                + "\n"
            )
            f.flush()
        if i % 25 == 0:
            print(i, flush=True)
