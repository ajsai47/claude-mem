"""Small, isolated NeMo + Nemotron decision chain smoke test."""
import argparse
import asyncio
import json
from pathlib import Path
import tempfile

from nat.builder.workflow_builder import WorkflowBuilder
from nat.memory.models import MemoryItem
from claude_mem_nat.register import ClaudeMemConfig
from benchmark import ask, USER


async def run(url, out):
    records = [
        "[atlas-1] Changed the gateway from PEPPER to YELLOW.",
        "[atlas-10] Changed the gateway from PEPPER to SILVER.",
        "[atlas-1] Adopted COBALT for the gateway, retiring YELLOW.",
        "[atlas-1] The gateway now uses MAROON instead of COBALT. Ticket OPS-42.",
        "[atlas-1] Rejected proposal. Changed the gateway from MAROON to COPPER.",
    ]
    tasks = [
        ("Which gateway is active for atlas-1?", "MAROON"),
        ("What was the previous gateway for atlas-1?", "COBALT"),
        ("What gateway did atlas-1 use two revisions ago?", "YELLOW"),
        ("What gateway did atlas-1 use three revisions ago?", "PEPPER"),
    ]
    results = []
    with tempfile.TemporaryDirectory() as root:
        config = ClaudeMemConfig(project="demo", data_dir=root, decision_context=True)
        async with WorkflowBuilder() as first:
            memory = await first.add_memory_client("history", config)
            for record in records:
                await memory.add_items([MemoryItem(user_id=USER, memory=record)])
        async with WorkflowBuilder() as second:
            memory = await second.add_memory_client("history", config)
            for query, expected in tasks:
                hits = await memory.search(query, user_id=USER)
                if len(hits) != 1 or "decision-context" not in (hits[0].tags or []):
                    raise RuntimeError("Expected a single derived decision")
                # Explain the schema to the reader. The generic lookup prompt expects
                # prose notes, while this provider returns a scoped field.
                prompt = query + " Return the recorded field from this query's JSON result."
                answer, usage = ask(url, prompt, [hits[0].memory])
                results.append(dict(query=query, reader_query=prompt, expected=expected, answer=answer,
                                    evidence=json.loads(hits[0].memory), usage=usage))
    out.write_text(json.dumps(dict(records=records, results=results), indent=2))
    correct = sum(r["answer"] == r["expected"] for r in results)
    print(f"{correct}/{len(tasks)} exact answers")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    asyncio.run(run(args.url, args.out))
