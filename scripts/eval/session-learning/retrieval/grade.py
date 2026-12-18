import json
from collections import Counter
from pathlib import Path

targets = json.loads(Path("targets.json").read_text())
answers = list(map(json.loads, Path("generation.jsonl").read_text().splitlines()))
expected = {"sqlite", "mem0", "zep", "rrf", "cmem", "cmem_brief", "cmem_context"}
if Path("previous.json").exists():
    expected.add("previous")
if Path("previous_decision.json").exists():
    expected.add("previous_context")
assert {r["arm"] for r in answers} == expected
assert len(answers) == len({(r["id"], r["arm"]) for r in answers}) == len(targets) * len(expected)
matrix = {}
for row in answers:
    key = row["id"]
    matrix.setdefault(key, {})[row["arm"]] = (
        targets[key].casefold() == row["answer"].casefold()
    )
assert matrix.keys() == targets.keys()
scores = {}
for arm in matrix["000-current"]:
    assert all(arm in v for v in matrix.values())
    right = Counter(k.split("-")[1] for k, v in matrix.items() if v[arm])
    paired = Counter((v["cmem"], v[arm]) for v in matrix.values())
    scores[arm] = {
        "total": sum(right.values()),
        "by_type": dict(right),
        "cmem_wins": paired[True, False],
        "cmem_losses": paired[False, True],
        "tokens": sum(x["tokens"] for x in answers if x["arm"] == arm),
    }
print(json.dumps(scores, indent=2))
Path("generation-scores.json").write_text(json.dumps(scores, indent=2))
