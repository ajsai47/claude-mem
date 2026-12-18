"""Independent post-implementation test set. Do not tune on its outcomes."""

import hashlib
import json
import random
import sys
from pathlib import Path

rng = random.Random(int(sys.argv[1]))
docs, questions, labels, targets = {}, {}, {}, {}


def code():
    return "".join(rng.choices("ABCDEFGHJKLMNPQRSTUVWXYZ", k=6))


for i in range(60):
    project = code()
    subject = rng.choice(
        [
            "cache policy",
            "index format",
            "ingest region",
            "release queue",
            "storage backend",
            "routing profile",
            "build image",
            "auth provider",
        ]
    )
    old, new, reject, fix, why, bad = [code() for _ in range(6)]
    ref = f"OPS-{rng.randrange(10000, 99999)}"
    topic = f"{project} {subject}"

    def add(text):
        key = f"s{len(docs):04}"
        docs[key] = text
        return key

    add(f"{topic} initially used {old}. The original setup passed validation.")
    move = add(
        rng.choice(
            [
                f"{project} approved change {ref}. Switched the {subject} from {old} to {new} because of {why}.",
                f"{project} ticket {ref} applied successfully. The {subject} was moved from {old} to {new} due to {why}.",
                f"{project} completed migration {ref}. The new {subject} is {new}, replacing {old}. Rationale: {why}.",
                f"{project} decision {ref} took effect. We retired {old} and selected {new} for the {subject}. Reason: {why}.",
            ]
        )
    )
    failed = add(
        f"{project} encountered a failure during validation. Tried {bad}. It failed again."
    )
    remedy = add(
        rng.choice(
            [
                f"{project} validation failed. Operators ran {fix} and tests passed.",
                f"{project} outage during validation. Service recovered after applying {fix}.",
                f"{project} validation error. The operator executed {fix}, which resolved the issue.",
                f"{project} validation failure. The successful workaround was {fix}. Recovery verified.",
            ]
        )
    )
    add(f"{topic}: proposed replacing {new} with {reject}. Rejected. No change.")
    add(f"{project} nightly documentation rebuild completed. No configuration changes.")
    for kind, query, answer, key in [
        ("current", f"Which {subject} is active for {project} now?", new, move),
        (
            "prior",
            f"What did {project} use for its {subject} immediately before the last applied change?",
            old,
            move,
        ),
        (
            "reason",
            f"What was the reason code for the {project} {subject} change?",
            why,
            move,
        ),
        (
            "reference",
            f"Which ticket ID records the approved {subject} change for {project}?",
            ref,
            move,
        ),
        (
            "recovery",
            f"Which action fixed the {project} validation failure?",
            fix,
            remedy,
        ),
    ]:
        q = f"{i:03}-{kind}"
        questions[q] = query
        labels[q] = [kind, [key]]
        targets[q] = answer
for name, data in [
    ("documents", docs),
    ("questions", questions),
    ("labels", labels),
    ("targets", targets),
]:
    raw = json.dumps(data, sort_keys=True).encode()
    Path(name + ".json").write_bytes(raw)
    print(name, hashlib.sha256(raw).hexdigest())
