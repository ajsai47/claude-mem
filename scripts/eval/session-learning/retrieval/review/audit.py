"""Rebuild synthetic inputs and audit the local Nemotron comparison without weights."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
ARMS = ["cmem_context", "previous_context", "cmem", "mem0", "zep", "sqlite"]


def check(ok, message):
    if not ok:
        raise ValueError(message)


def owner(text):
    return text.removeprefix("Project ").split()[0].strip("[]")


def audit(spec):
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run([sys.executable, ROOT.parent / spec["generator"], spec["seed"]],
                       check=True, cwd=tmp, stdout=subprocess.DEVNULL)
        for key, digest in spec["hashes"].items():
            data = (Path(tmp) / (key + ".json")).read_bytes()
            check(hashlib.sha256(data).hexdigest() == digest, f"Input mismatch in {key}")
        docs, labels, gold = [json.loads((Path(tmp) / (k+".json")).read_text())
                              for k in ("documents", "labels", "targets")]
    bundle = (ROOT / spec["file"]).read_bytes()
    check(hashlib.sha256(bundle).hexdigest() == spec["sha256"], "Output digest differs")
    rows = list(map(json.loads, bundle.splitlines()))
    check(len(rows) == len(gold) == 300 and {r["id"] for r in rows} == set(gold), "Missing case")
    scores = dict.fromkeys(ARMS, 0)
    mixed = dict.fromkeys(["cmem", "mem0", "zep", "sqlite"], 0)
    projected = wrong = wrong_source = 0
    for row in rows:
        key = row["id"]
        truth = gold[key].casefold()
        for arm in scores:
            scores[arm] += row["answers"][arm].strip().casefold() == truth
        target = labels[key][1][0]
        for arm in mixed:
            ids = row["hits"][arm]
            check(len(ids) == len(set(ids)) == 3, "Unexpected retrieval length")
            mixed[arm] += any(owner(docs[x]) != owner(docs[target]) for x in ids)
        if row["field"]:
            projected += 1
            value, path = row["field"]
            check(path and set(path) <= set(row["hits"]["cmem"]), "Unknown citation")
            check(value in docs[path[-1]], "Unsubstantiated value")
            wrong += value.casefold() != truth
            wrong_source += path[-1] != target
    print(spec["file"], scores, "mixed", mixed, "fields/wrong/wrong source",
          projected, wrong, wrong_source)
    return scores


if __name__ == "__main__":
    runs = [audit(spec) for spec in json.loads((ROOT/"manifest.json").read_text())]
    check(len(runs) == 5, "Expected five cohorts")
    print("Development / 1200", {arm: sum(r[arm] for r in runs[:-1]) for arm in ARMS})
    print("Unseen / 300", runs[-1])
