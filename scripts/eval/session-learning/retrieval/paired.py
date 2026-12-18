"""Paired differences in percentage points. Resample whole synthetic projects."""

import json
from pathlib import Path

import numpy as np


def load(name):
    return json.loads(Path(name + ".json").read_text())


rows = load("pairs")
synthetic = Path("targets.json").exists()
report = {}
rng = np.random.default_rng(17)


def compare(metric, left, right, differences):
    units = {}
    for key, delta in differences.items():
        units.setdefault(key.split("-")[0] if synthetic else key, []).append(delta)
    means = np.array([np.mean(group) for group in units.values()])
    samples = np.concatenate(
        [rng.choice(means, (500, len(means))).mean(axis=1) for _ in range(20)]
    )
    diff = np.array(list(differences.values()))
    report[f"{metric} {left} vs {right}"] = {
        "wins": int((diff > 0).sum()),
        "ties": int((diff == 0).sum()),
        "losses": int((diff < 0).sum()),
        "delta": round(100 * diff.mean(), 2),
        "interval": np.round(100 * np.quantile(samples, [0.025, 0.975]), 2).tolist(),
        "unit": "project" if synthetic else "question",
    }


for left in ("cmem", "rrf"):
    for arm in sorted(next(iter(rows.values())).keys() - {"type", "cmem"}):
        if arm == left:
            continue
        for i, k in enumerate((1, 3, 10)):
            compare(
                f"recall@{k}",
                left,
                arm,
                {q: v[left][i] - v[arm][i] for q, v in rows.items()},
            )

if synthetic:
    gold = load("targets")
    answers = {}
    for r in map(json.loads, Path("generation.jsonl").read_text().splitlines()):
        answers.setdefault(r["arm"], {})[r["id"]] = (
            r["answer"].casefold() == gold[r["id"]].casefold()
        )
    for left in ("cmem", "cmem_brief", "cmem_context", "rrf"):
        for right in sorted(answers.keys() - {left}):
            compare(
                "answer",
                left,
                right,
                {q: answers[left][q] - answers[right][q] for q in gold},
            )
Path("paired.json").write_text(json.dumps(report, indent=2))
