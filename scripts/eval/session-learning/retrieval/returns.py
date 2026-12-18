"""Fifth cohort. Recurring values, concurrent settings and a mix of log styles."""
import hashlib
import json
import random
import sys
from pathlib import Path

rng = random.Random(int(sys.argv[1]))
docs, queries, labels, targets, groups = {}, {}, {}, {}, {}
used = set()


def code():
    while True:
        v = "".join(rng.choices("ABCDEFGHJKLMNPQRSTUVWXYZ", k=6))
        if v not in used:
            used.add(v)
            return v


def save(text):
    key = f"s{len(docs):04}"
    docs[key] = text
    return key


for pair in range(30):
    root = code().lower()
    base = rng.choice(["routing table", "storage class", "build queue", "image tag", "audit sink"])
    initial = code()
    for suffix in ("1", "10"):
        project = f"{root}-{suffix}"
        owner = rng.choice([f"Project {project}", f"[{project}]", f"{project} |"])
        topic, other = rng.sample([base, base + " fallback"], 2)
        a, b, c, d = initial, code(), code(), code()
        states = rng.choice([[a,b,c,b,d], [a,b,a,c,b], [a,b,c,d,b]])
        p = f"{len(queries)//5:03}"
        save(f"{owner} We began with {states[0]} for the {topic}.")
        tickets = [f"RFC-{n}" for n in rng.sample(range(10000, 99999), 4)]
        evidence, styles = [], []
        noise = rng.sample(range(4), 3)
        for i, (src, dst, ref) in enumerate(zip(states, states[1:], tickets)):
            prose = [
                f"Change {ref} completed. The {topic} moved from {src} to {dst}.",
                f"Release {ref} shipped. {dst} superseded {src} for the {topic}.",
                f"Ticket {ref} closed. The {topic} now points to {dst} instead of {src}.",
                f"Under {ref}, we swapped out {src} for {dst} on the {topic}.",
                f"Approval {ref}. The {topic} had been {src}. It is {dst} as of this release.",
                f"{ref} cleared. For the {topic}, we dropped {src} in favor of {dst}.",
            ]
            style = rng.randrange(len(prose))
            styles.append(style)
            evidence.append(save(f"{owner} {prose[style]}"))
            if i in noise[:2]:
                save(f"{owner} Changed the {other} from {dst} to {code()}. Ticket ALT-{100+i}.")
            if i == noise[2]:
                save(f"{owner} Declined the request to replace {dst} with {code()} for the {topic}.")
        fix = code()
        save(f"{owner} Provisioning failed again when the operator ran {code()}.")
        remedy = save(rng.choice([
            f"{owner} Provisioning recovered after the operator ran {fix}.",
            f"{owner} Executing {fix} brought provisioning back online.",
            f"{owner} Provisioning error. Ran {fix}. Tests passed.",
        ]))
        save(f"{owner} Published meeting minutes about the {other}.")
        depth = rng.choice([2, 3])
        groups[p] = dict(styles=styles, depth=depth, longer=topic != base, revisited=states[-1] in states[:-1])
        distance = {2: "two", 3: "three"}[depth]
        for kind, query, target, source in [
            ("current", f"Which {topic} is currently in use on {project}?", states[-1], evidence[-1]),
            ("prior", f"Give the previous {topic} for {project}.", states[-2], evidence[-1]),
            ("earlier", f"What did {project} use for its {topic} {distance} changes ago?", states[-1-depth], evidence[-depth]),
            ("reference", f"Which ticket authorized the most recent {topic} change on {project}?", tickets[-1], evidence[-1]),
            ("recovery", f"What command got provisioning working again on {project}?", fix, remedy),
        ]:
            q = p + "-" + kind
            queries[q], labels[q], targets[q] = query, [kind, [source]], target

assert len(queries) == 300 and len(docs) == 660
for name, data in [("documents", docs), ("questions", queries), ("labels", labels),
                   ("targets", targets), ("groups", groups)]:
    payload = json.dumps(data, sort_keys=True).encode()
    Path(name + ".json").write_bytes(payload)
    print(name, hashlib.sha256(payload).hexdigest())
