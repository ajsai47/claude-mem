"""Validate and render a self-contained, offline benchmark review."""

import json
import sys
from pathlib import Path

root = Path(sys.argv[1])
read = lambda name: [
    json.loads(line) for line in (root / name).read_text().splitlines()
]
captures = read("capture.jsonl")
rows = read("answers.jsonl")
if (root / "extra.jsonl").exists():
    rows += read("extra.jsonl")
arms = list(dict.fromkeys(row["arm"] for row in rows))
projects = list(dict.fromkeys(row["project"] for row in rows))
tasks = list(dict.fromkeys(row["task"] for row in rows))
assert len(captures) == 20 and len(projects) == 4 and len(tasks) == 7
assert len(arms) in (7, 8, 11, 12)
assert (
    len({(r["arm"], r["project"], r["task"]) for r in rows})
    == len(rows)
    == 28 * len(arms)
)
targets = {(r["task"], r["project"]): r["target"] for r in rows}
assert all(r["target"] == targets[r["task"], r["project"]] for r in rows)
labels = {
    "empty": "No history",
    "recent": "Recent raw · 3",
    "sqlite": "SQLite FTS5 · 3",
    "raw": "Full raw history",
    "search": "CMEM search · 3",
    "timeline": "CMEM timeline · 3",
    "handoff": "CMEM decision handoff",
    "captured": "CMEM all observations",
    "compact": "CMEM + evidence quotes",
    "compactRaw": "Raw + evidence quotes",
    "mem0": "Mem0 extracted · 3",
    "mem0_raw": "Mem0 direct · 3",
}
summary = {}
for arm in arms:
    group = [r for r in rows if r["arm"] == arm]
    summary[arm] = {
        task: sum(r["correct"] for r in group if r["task"] == task) for task in tasks
    }
    summary[arm]["paired"] = sum(
        sum(
            r["correct"]
            for r in group
            if r["project"] == project and r["task"] in {"current", "prior"}
        )
        == 2
        for project in projects
    )
    summary[arm]["total"] = sum(r["correct"] for r in group)
    summary[arm]["mean_input"] = round(sum(r["tokens"] for r in group) / len(group))
    summary[arm]["reason_phrase"] = sum(
        r["target"].lower() in r["answer"].lower()
        for r in group
        if r["task"] == "decision"
    )
    print(arm, *summary[arm].values())
(root / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
data = {
    "raw": {r["project"]: r["records"] for r in rows if r["arm"] == "raw"},
    "rows": rows,
    "captures": captures,
    "labels": labels,
    "summary": summary,
    "projects": projects,
    "tasks": tasks,
}
page = Path(__file__).with_name("review.html").read_text()
(root / "index.html").write_text(
    page.replace("/*REPORT*/", json.dumps(data).replace("<", "\\u003c"))
)
