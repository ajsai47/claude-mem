"""Synthetic cross-session recall. No credentials or personal data required."""
import argparse
import asyncio
import hashlib
from importlib.metadata import version
import json
from pathlib import Path
import platform
import random
import subprocess
import tempfile
import time
import urllib.request

from nat.builder.workflow_builder import WorkflowBuilder
from nat.memory.models import MemoryItem
from claude_mem_nat.register import ClaudeMemConfig

USER = "operator"
SERVICES = "atlas birch comet dune ember fern glacier harbor iris juniper kelp lunar".split()
FIELDS = ["rollback artifact", "deployment region", "approval ticket", "incident channel"]


def fixture(seed):
    rng = random.Random(seed)
    cases = []
    for service in SERVICES:
        for field in FIELDS:
            answer = f"{rng.randrange(16**6):06X}"
            query = f"{service} {field}"
            cases.append((query, answer, f"{query} is {answer}."))
    rng.shuffle(cases)
    return cases


def ask(url, query, notes):
    prompt = ("Read these deployment records. Return only the six-character code "
              "for the requested service and field. If absent return UNKNOWN.\n"
              + "\n".join(notes) + "\nRequested: " + query)
    payload = dict(model="nemotron", messages=[dict(role="user", content=prompt)],
                   temperature=0, seed=17, max_tokens=48,
                   chat_template_kwargs={"enable_thinking": False})
    req = urllib.request.Request(url + "/v1/chat/completions", json.dumps(payload).encode(),
                                 {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        result = json.load(r)
    return result["choices"][0]["message"]["content"].strip(), result["usage"]


async def run(args):
    cases = fixture(args.seed)
    results = []
    with tempfile.TemporaryDirectory() as root:
        config = ClaudeMemConfig(project="deployments", data_dir=root)
        async with WorkflowBuilder() as first:
            memory = await first.add_memory_client("history", config)
            await memory.add_items([MemoryItem(user_id=USER, memory=row[2]) for row in cases])
        async with WorkflowBuilder() as second:
            memory = await second.add_memory_client("history", config)
            for i, (query, answer, _) in enumerate(cases):
                start = time.perf_counter()
                hits = await memory.search(query, top_k=3, user_id=USER)
                elapsed = (time.perf_counter() - start) * 1000
                texts = [hit.memory for hit in hits]
                rank = next((j for j, text in enumerate(texts, 1) if answer in text), None)
                row = dict(query=query, answer=answer, notes=texts, rank=rank,
                           search_ms=round(elapsed, 2))
                results.append(row)
                if i < args.questions:
                    for arm, notes in [("none", []), ("recent", [x[2] for x in cases[-3:]]),
                                       ("retrieved", texts)]:
                        start = time.perf_counter()
                        output, usage = ask(args.url, query, notes)
                        row[arm] = dict(output=output, correct=output == answer, usage=usage,
                                        ms=round((time.perf_counter()-start)*1000, 2))
                    print(query, answer, *(row[a]["output"] for a in ("none", "recent", "retrieved")),
                          flush=True)
    timings = sorted(x["search_ms"] for x in results)
    summary = dict(queries=len(results), hits_at_1=sum(x["rank"] == 1 for x in results),
                   hits_at_3=sum(bool(x["rank"]) for x in results),
                   p50_ms=timings[23], p95_ms=timings[45], questions=args.questions)
    if args.questions:
        for arm in ("none", "recent", "retrieved"):
            summary[arm] = sum(x[arm]["correct"] for x in results[:args.questions])
    report = dict(summary=summary, seed=args.seed, nat=version("nvidia-nat-core"),
                  python=platform.python_version(), platform=platform.system()+" "+platform.machine(),
                  bun=subprocess.check_output(["bun", "--version"], text=True).strip(),
                  benchmark_sha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
                  rows=results)
    if args.questions:
        with urllib.request.urlopen(args.url + "/v1/models", timeout=10) as response:
            report["models"] = json.load(response)["data"]
    args.out.write_text(json.dumps(report, indent=2) + "\n")
    print(summary)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--seed", type=int, default=17)
    parser.add_argument("--questions", type=int, choices=range(49), default=0)
    parser.add_argument("--url", default="http://127.0.0.1:18089")
    parser.add_argument("--out", type=Path, required=True)
    asyncio.run(run(parser.parse_args()))
