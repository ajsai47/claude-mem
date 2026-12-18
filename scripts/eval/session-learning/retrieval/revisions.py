"""Freeze a second set with multiple applied changes and competing proposals."""
import hashlib
import json
import random
import sys
from pathlib import Path

rng = random.Random(int(sys.argv[1]))
docs, questions, labels, targets = {}, {}, {}, {}
used = set()


def code():
    while True:
        value = "".join(rng.choices("ABCDEFGHJKLMNPQRSTUVWXYZ", k=6))
        if value not in used:
            used.add(value)
            return value


def add(text):
    key = f"s{len(docs):04}"
    docs[key] = text
    return key


for i in range(60):
    project, first, prior, active, alternative, why, fix, bad = [code() for _ in range(8)]
    topic = rng.choice(["event broker", "snapshot format", "backup region",
                        "worker pool", "proxy policy", "artifact registry"])
    ref, old = [f"CHG-{n}" for n in rng.sample(range(10000, 99999), 2)]
    prefix = f"{project} | {topic}"
    add(f"{prefix} started on {first}.")
    add(f"{prefix} switched from {first} to {prior}. Approved under {old} for reason {code()}.")
    proposal = f"{prefix} | Reviewers rejected the proposal to adopt {alternative}. No deployment."
    before = rng.choice([True, False])
    if before:
        add(proposal)
    change = add(rng.choice([
        f"{prefix} | Ticket {ref} shipped. Replaced {prior} with {active} because of {why}.",
        f"{project} deployed {ref}. Changed the {topic} from {prior} to {active} due to {why}.",
        f"{prefix} | Running {active} in place of {prior} following approval {ref}. Reason code {why}.",
        f"{prefix} | {ref} complete. Previous value {prior}. Live value {active}. Driver {why}.",
    ]))
    if not before:
        add(proposal)
    add(f"{project} preflight failed. Attempted {bad} without success.")
    recovery = add(rng.choice([
        f"{project} preflight failure. Ran {fix}. Tests passed.",
        f"{project} preflight recovered only after command {fix}. Checks green.",
        f"{project} resolved its preflight error using {fix}. Verified by a successful retry.",
    ]))
    add(f"{project} generated the release notes. No production changes.")
    for kind, prompt, answer, key in [
        ("current", rng.choice([f"What is the current {topic} for {project}?",
                                f"Which {topic} is live in {project} today?"]), active, change),
        ("prior", rng.choice([f"Which {topic} was in use for {project} just before the latest deployment?",
                              f"Give the previous {topic} value for {project}, one revision back."]), prior, change),
        ("reason", f"Which reason code explains the latest {topic} deployment for {project}?", why, change),
        ("reference", f"Give the change ticket for the current {topic} in {project}.", ref, change),
        ("recovery", f"What command restored preflight for {project}?", fix, recovery),
    ]:
        q = f"{i:03}-{kind}"
        questions[q], targets[q], labels[q] = prompt, answer, [kind, [key]]

for name, data in [("documents", docs), ("questions", questions),
                   ("labels", labels), ("targets", targets)]:
    raw = json.dumps(data, sort_keys=True).encode()
    Path(name + ".json").write_bytes(raw)
    print(name, hashlib.sha256(raw).hexdigest())
