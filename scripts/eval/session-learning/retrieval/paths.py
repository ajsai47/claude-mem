"""Fourth cohort. Independent wording, four transitions, and concurrent subjects."""
import hashlib
import json
from pathlib import Path
import random
import sys

rng = random.Random(int(sys.argv[1]))
docs, queries, labels, gold = {}, {}, {}, {}
used = set()


def code():
    while True:
        value = "".join(rng.choices("ABCDEFGHJKLMNPQRSTUVWXYZ", k=6))
        if value not in used:
            used.add(value)
            return value


def save(body):
    key = f"s{len(docs):04}"
    docs[key] = body
    return key


for pair in range(30):
    name = code().lower()
    topic, other = rng.sample(["gateway image", "ledger format", "compute region",
                               "delivery channel", "ingress rule", "archive tier"], 2)
    original = code()
    for suffix in ("1", "10"):
        project = name + "-" + suffix
        prefix = rng.choice([f"[{project}]", f"Project {project}", f"{project} |"])
        states = [original] + [code() for i in range(4)]
        if rng.choice([False, True]):
            states[3] = original  # A legitimate return to a previous setting.
        tickets = [f"OPS-{n}" for n in rng.sample(range(10000, 99999), 4)]
        sources = []
        stray, rejected = rng.sample(range(4), 2)
        save(f"{prefix} Initial {topic} was {original}.")
        for i, (a, b, ticket) in enumerate(zip(states, states[1:], tickets)):
            sources.append(save(rng.choice([
                f"{prefix} Change {ticket} accepted. We moved the {topic} from {a} to {b}.",
                f"{prefix} Ticket {ticket} complete. The {topic} now runs {b} in place of {a}.",
                f"{prefix} Replaced {a} with {b} for the {topic}. Decision {ticket}.",
                f"{prefix} {ticket} went through. The {topic} transitioned from {a} to {b}.",
                f"{prefix} Per ticket {ticket}, {b} displaced {a} as the {topic}.",
            ])))
            if i == stray:
                save(f"{prefix} Switched the {other} from {b} to {code()}. Ticket AUX-94.")
            if i == rejected:
                save(f"{prefix} Rejected proposal. Change the {topic} from {b} to {code()}.")
        save(f"{prefix} Reload error. Tried {code()} but the error persisted.")
        fix = code()
        recovered = save(rng.choice([
            f"{prefix} The reload succeeded after invoking {fix}.",
            f"{prefix} Reload failed. We executed {fix}. Verified recovery.",
            f"{prefix} Successful reload confirmed with {fix}.",
        ]))
        save(f"{prefix} Published the weekly configuration report.")
        for kind, text, value, source in [
            ("current", f"Give the active {topic} on {project}.", states[4], sources[3]),
            ("prior", f"Which {topic} did {project} use one revision back?", states[3], sources[3]),
            ("earlier", f"For {project}, which {topic} was in effect three revisions ago?", states[1], sources[1]),
            ("reference", f"What is the approval ticket for the latest {topic} selection on {project}?", tickets[3], sources[3]),
            ("recovery", f"Which command made the reload succeed for {project}?", fix, recovered),
        ]:
            q = f"{len(queries) // 5:03}-{kind}"
            queries[q], labels[q], gold[q] = text, [kind, [source]], value

assert len(docs) == 600 and len(queries) == 300
for name, content in [("documents", docs), ("questions", queries),
                      ("labels", labels), ("targets", gold)]:
    raw = json.dumps(content, sort_keys=True).encode()
    Path(name + ".json").write_bytes(raw)
    print(name, hashlib.sha256(raw).hexdigest())
