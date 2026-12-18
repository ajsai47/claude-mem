"""Post-run audit of entity mixing and paired answer accuracy, without re-ranking."""
import json
import random
import re
from pathlib import Path
from statistics import mean


def load(name):
    return json.loads(Path(name + ".json").read_text())


def owner(body):
    # The generators assign a single leading owner to each document.
    return body.removeprefix("Project ").split()[0].strip("[]")


docs = load("documents")
questions = load("questions")
labels = load("labels")
gold = load("targets")
answers = {}
for row in map(json.loads, Path("generation.jsonl").read_text().splitlines()):
    q = row["id"]
    answers.setdefault(row["arm"], {})[q] = gold[q].casefold() == row["answer"].casefold()
assert set(gold) == set(labels) == set(questions)
siblings = any(key.endswith("-earlier") for key in questions)
owners = {key: owner(body) for key, body in docs.items()}
expected = {q: owners[keys[0]] for q, (_, keys) in labels.items()}
assert len(set(owners.values())) == len(set(expected.values())) == 60
for q, name in expected.items():
    assert re.search(r"(?<![\w-])" + re.escape(name) + r"(?![\w-])", questions[q])
projects = sorted({q.split("-")[0] for q in gold})
assert all(len({expected[q] for q in gold if q.startswith(i + "-")}) == 1 for i in projects)
if siblings:
    for i in range(0, len(projects), 2):
        assert expected[f"{i:03}-current"] + "0" == expected[f"{i+1:03}-current"]


def paired(other, policy="cmem"):
    # Resample siblings together. Every block has the same number of questions.
    groups = {}
    for q in sorted(gold):
        unit = int(q.split("-")[0]) // (2 if siblings else 1)
        groups.setdefault(unit, []).append(answers[policy][q] - answers[other][q])
    rng = random.Random(17)
    values = [mean(g) for g in groups.values()]
    draws = sorted(sum(rng.choices(values, k=len(values))) * 100 / len(values) for _ in range(10000))
    return dict(blocks=len(values), delta=round(mean(values) * 100, 2),
                interval=[round(draws[i], 2) for i in [249, 9749]])


# Validate every projected source against the actual context, after generation.
ids = list(docs)
for strategy, projection in [("cmem", "decision"), ("previous", "previous_decision")]:
    if not Path(projection + ".json").exists():
        continue
    ranks = load(strategy)
    for q, lines in load(projection).items():
        for line in lines:
            record = json.loads(line)
            assert all(1 <= i <= len(ids) for i in record["sources"])
            sources = [ids[i - 1] for i in record["sources"]]
            assert sources and set(sources) <= set(ranks[q][:3])
            assert all(owners[k] == expected[q] for k in sources)
            assert record["recorded"] in docs[sources[-1]]
report = {}
for arm, correct in answers.items():
    assert set(correct) == set(gold)
    state = ["current", "prior"] + (["earlier"] if siblings else [])
    complete = sum(all(correct[i + "-" + k] for k in state) for i in projects)
    entry = dict(total=sum(correct.values()), complete=complete, paired=paired(arm), context_pair=paired(arm, "cmem_context"))
    if arm not in ("cmem_brief", "cmem_context", "previous_context"):
        ranks = load(arm)
        assert set(ranks) == set(questions)
        wrong = {q: [k for k in ids[:3] if owners[k] != expected[q]] for q, ids in ranks.items()}
        entry.update(mixed=sum(bool(x) for x in wrong.values()),
                     foreign=sum(map(len, wrong.values())),
                     slots=sum(len(ids[:3]) for ids in ranks.values()),
                     missing=sum(len(ids) < 3 for ids in ranks.values()),
                     foreign_ids={q: ids for q, ids in wrong.items() if ids})
    report[arm] = entry
Path("isolation.json").write_text(json.dumps(report, indent=2))
