"""Paired retrieval scores. Use labels only after ranking."""

import json
from pathlib import Path


def load(name):
    return json.loads(Path(name + ".json").read_text())


labels = load("labels")
docs = load("documents")
scores = {}
rows = {}
arms = ["sqlite", "rrf", "cmem", "mem0", "zep", "dense"]
if Path("previous.json").exists():
    arms.append("previous")
for arm in arms:
    ranked = load(arm)
    assert ranked.keys() == labels.keys()
    scores[arm] = {}
    for q, (kind, keys) in labels.items():
        hits = ranked[q]
        assert len(hits) == len(set(hits)) <= 10 and set(hits) <= docs.keys()
        rows.setdefault(q, {"type": kind})[arm] = [
            len(set(hits[:k]) & set(keys)) / len(set(keys)) for k in [1, 3, 10]
        ]
    for category in ["all"] + sorted({x[0] for x in labels.values()}):
        group = [r for r in rows.values() if category == "all" or r["type"] == category]
        scores[arm][category] = [len(group)] + [
            round(100 * sum(r[arm][i] for r in group) / len(group), 2) for i in range(3)
        ]
    print(arm, scores[arm]["all"])
for arm in ("sqlite", "rrf", "mem0", "zep"):
    diff = [r["cmem"][2] - r[arm][2] for r in rows.values()]
    print(
        "CMEM vs",
        arm,
        "wins/ties/losses",
        sum(x > 0 for x in diff),
        diff.count(0),
        sum(x < 0 for x in diff),
    )
Path("scores.json").write_text(json.dumps(scores, indent=2))
Path("pairs.json").write_text(json.dumps(rows))
