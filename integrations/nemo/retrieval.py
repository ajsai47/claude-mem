"""Measure lexical sensitivity independently of model generation."""
import asyncio
import json
import sys
import tempfile
from pathlib import Path

from nat.builder.workflow_builder import WorkflowBuilder
from nat.memory.models import MemoryItem
from claude_mem_nat.register import ClaudeMemConfig
from benchmark import USER, FIELDS, fixture

SYNONYMS = dict(zip(FIELDS, ["revert package", "hosting zone", "authorization request", "outage room"]))


async def evaluate():
    cases = fixture(17)
    rows = []
    with tempfile.TemporaryDirectory() as directory:
        config = ClaudeMemConfig(project="deployments", data_dir=directory)
        async with WorkflowBuilder() as builder:
            memory = await builder.add_memory_client("history", config)
            await memory.add_items([MemoryItem(user_id=USER, memory=row[2]) for row in cases])
            for query, answer, _ in cases:
                name, field = query.split(" ", 1)
                for category, question in [
                    ("exact", query),
                    ("question", f"What is the {field} for {name}?"),
                    ("synonym", f"{name} {SYNONYMS[field]}"),
                ]:
                    hits = await memory.search(question, user_id=USER, top_k=3)
                    rank = next((i for i, h in enumerate(hits, 1) if answer in h.memory), None)
                    rows.append(dict(category=category, query=question, answer=answer, rank=rank,
                                     hits=[h.memory for h in hits]))
    summary = {}
    for category in ("exact", "question", "synonym"):
        ranks = [r["rank"] for r in rows if r["category"] == category]
        summary[category] = dict(n=len(ranks), hit1=ranks.count(1), hit3=sum(map(bool, ranks)),
                                 mrr3=round(sum(1/r for r in ranks if r)/len(ranks), 4))
    print(summary)
    Path(sys.argv[1]).write_text(json.dumps(dict(summary=summary, rows=rows), indent=2) + "\n")


if __name__ == "__main__":
    asyncio.run(evaluate())
