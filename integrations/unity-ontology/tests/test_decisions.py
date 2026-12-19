import json
from pathlib import Path

import pytest
from unitycatalog.knowledge.connectors import load_connector, sync
from unitycatalog.knowledge.testing import FakeKnowledgeServer

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures"


def read(name):
    return json.loads((FIXTURES / name).read_text())


def connector(tmp_path, data, review, keys="churn"):
    options = {"project": "retention", "keys": keys}
    for name, value in [("export", data), ("review", review)]:
        path = tmp_path / name
        path.write_text(json.dumps(value))
        options[name] = str(path)
    return load_connector("decision_memory").from_options(**options)


def test_two_sessions_and_an_older_replay(tmp_path):
    fake = FakeKnowledgeServer()
    client = fake.client()
    source = client.create_source("Retention")["name"]
    data = read("export.json")
    review = read("review.json")
    current = connector(tmp_path, data, review)
    review["rules"][0].update(
        id=7, created_at_epoch=1700000000001, summary="Include trials."
    )
    earlier = connector(tmp_path, data, review)
    for snapshot, outcome in [
        (earlier, "CREATED"),
        (current, "REPLACED"),
        (current, "UNCHANGED"),
        (earlier, "STALE"),
    ]:
        assert sync(client, source, snapshot).counts[outcome] == 1
    stored = fake.source_snippets(source)
    assert list(stored) == ["retention/churn"]
    rule = stored["retention/churn"]
    assert rule["source_update_time"] == "2023-11-14T22:13:20.002Z"
    assert (
        rule["snippet"]["body"]
        == "Exclude trials from churn.\n\nDecision observation #9"
    )
    assert rule["snippet"]["asset_links"] == [
        {
            "category": "RELATED_ASSETS",
            "asset_type": "ASSET_TYPE_UC_TABLE",
            "asset_id": "acme.sales.customers",
        }
    ]
    for private in ("Private", "session-b", "Rejected", "narrative", "prompt_text"):
        assert private not in json.dumps(fake.merges)


@pytest.mark.parametrize(
    "case",
    [
        "wrong project",
        "different type",
        "ambiguous",
        "stale reference",
        "missing",
        "empty",
        "duplicate",
        "table",
        "partial",
        "wrong review",
    ],
)
def test_refuses_invalid_snapshot_before_sync(tmp_path, case):
    data, review = read("export.json"), read("review.json")
    row = data["observations"][1]
    rule = review["rules"][0]
    match case:
        case "wrong project":
            row["project"] = "retention-10"
        case "different type":
            row["type"] = "discovery"
        case "ambiguous":
            data["observations"][0]["id"] = row["id"]
        case "stale reference":
            row["created_at_epoch"] += 1
        case "missing":
            rule["id"] = 100
        case "empty":
            review["rules"] = []
        case "duplicate":
            review["rules"].append(rule)
        case "table":
            rule["table"] = ""
        case "partial":
            review["rules"].append(dict(rule, key="renewal", id=888))
        case "wrong review":
            review["project"] = "retention-10"
    with pytest.raises(ValueError):
        connector(tmp_path, data, review)


def test_missing_expected_key_blocks_partial_replay(tmp_path):
    with pytest.raises(ValueError):
        connector(tmp_path, read("export.json"), read("review.json"), "churn,renewal")
