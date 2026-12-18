"""Third challenge. Generate all projects after freezing the candidate policy."""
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
        v = "".join(rng.choices("ABCDEFGHJKLMNPQRSTUVWXYZ", k=6))
        if v not in used:
            used.add(v)
            return v


def add(body):
    key = f"s{len(docs):04}"
    docs[key] = body
    return key


for pair in range(30):
    family = code().lower()
    topic = rng.choice(["queue driver", "export codec", "runtime image",
                        "sync endpoint", "replica zone", "session store"])
    first = code()
    # The two siblings have overlapping names and share a real initial value.
    for suffix in ("1", "10"):
        project = f"{family}-{suffix}"
        prefix = rng.choice([f"[{project}]", f"Project {project}", f"{project} |"])
        values = [first, code(), code(), code()]
        tickets = [f"REL-{n}" for n in rng.sample(range(10000, 99999), 3)]
        sources = []
        add(f"{prefix} Original {topic} setting was {first}.")
        rejected_at = rng.randrange(3)
        for i, (src, dst, ticket) in enumerate(zip(values, values[1:], tickets)):
            sources.append(add(rng.choice([
                f"{prefix} Ticket {ticket} shipped. Changed the {topic} from {src} to {dst}.",
                f"{prefix} The {topic} was switched from {src} to {dst}. Issue {ticket} closed.",
                f"{prefix} Release {ticket} went live. The {topic} now uses {dst} instead of {src}.",
                f"{prefix} Adopted {dst} for the {topic}, retiring {src}. Approval {ticket}.",
            ])))
            if i == rejected_at:
                add(f"{prefix} Proposed {topic} migration from {dst} to {code()}. Rejected at review.")
        add(f"{prefix} Import failed. Retrying with {code()} failed again.")
        fix = code()
        repair = add(rng.choice([
            f"{prefix} Import failed. Ran {fix}. Tests passed.",
            f"{prefix} Successful import after the team ran {fix}.",
            f"{prefix} Operator verified import recovery using {fix}.",
        ]))
        add(f"{prefix} Published release documentation with no setting changes.")
        for kind, prompt, answer, source in [
            ("current", f"Which {topic} does {project} use today?", values[3], sources[2]),
            ("prior", f"What was the {topic} for {project} immediately before the current one?", values[2], sources[2]),
            ("earlier", f"What {topic} did {project} use two revisions ago?", values[1], sources[1]),
            ("reference", f"Identify the ticket for the latest {topic} rollout on {project}.", tickets[2], sources[2]),
            ("recovery", f"Which command fixed the import on {project}?", fix, repair),
        ]:
            key = f"{len(questions)//5:03}-{kind}"
            questions[key], targets[key], labels[key] = prompt, answer, [kind, [source]]

assert len(docs) == 480 and len(questions) == 300
for name, content in [("documents", docs), ("questions", questions),
                      ("labels", labels), ("targets", targets)]:
    payload = json.dumps(content, sort_keys=True).encode()
    Path(name + ".json").write_bytes(payload)
    print(name, hashlib.sha256(payload).hexdigest())
