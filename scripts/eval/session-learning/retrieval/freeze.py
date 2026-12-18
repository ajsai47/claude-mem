"""Freeze all positives before developing the policy, without inspecting answers."""

import hashlib
import json
import sys
from pathlib import Path

source = Path(sys.argv[1]).read_bytes()
assert (
    hashlib.sha256(source).hexdigest()
    == "821a2034d219ab45846873dd14c14f12cfe7776e73527a483f9dac095d38620c"
)
docs = {}
questions = {}
gold = {}
for x in json.loads(source):
    for key, turns in zip(
        x["haystack_session_ids"], x["haystack_sessions"], strict=True
    ):
        body = "\n".join(t["role"] + ": " + t["content"] for t in turns)
        assert docs.setdefault(key, body) == body
    i = x["question_id"]
    if not i.endswith("_abs"):
        questions[i] = x["question"]
        gold[i] = [x["question_type"], x["answer_session_ids"]]
assert len(questions) == 470 and len(docs) == 940
for name, data in [("documents", docs), ("questions", questions), ("labels", gold)]:
    payload = json.dumps(data, sort_keys=True, ensure_ascii=False).encode()
    Path(name + ".json").write_bytes(payload)
    print(name, hashlib.sha256(payload).hexdigest())
