"""Publish a reviewed projection of one project's decision observations."""

import json
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path

from unitycatalog.knowledge.connectors import Connector, SnippetItem


class DecisionMemory(Connector):
    """Resolve each reviewed rule against an exact decision in a local export."""

    name = "decision_memory"
    description = "Reviewed decisions with project-scoped observation references"

    def __init__(self, items: list[SnippetItem]):
        self._items = items

    def items(self):
        return list(self._items)

    @classmethod
    def from_options(cls, **options: str):
        if (
            set(options) != {"export", "review", "project", "keys"}
            or not options["project"].strip()
        ):
            raise ValueError(
                "Pass --option export=PATH, review=PATH project=NAME and keys=KEY,..."
            )
        try:
            data = json.loads(Path(options["export"]).read_text(encoding="utf-8"))
            review = json.loads(Path(options["review"]).read_text(encoding="utf-8"))
            items = _snapshot(options["project"], data, review)
            if sorted(options["keys"].split(",")) != [
                item.display_name for item in items
            ]:
                raise ValueError("Review does not cover the configured source keys")
            return cls(items)
        except (
            OSError,
            KeyError,
            TypeError,
            AttributeError,
            OverflowError,
            ValueError,
        ) as exc:
            raise ValueError(
                "Check the export, project, expected keys and reviewed decision snapshot"
            ) from exc


def _snapshot(project, data, review):
    if data["project"] != project or review["project"] != project:
        raise ValueError("Project mismatch")
    observations = data["observations"]
    if not isinstance(observations, list) or data["totalObservations"] != len(
        observations
    ):
        raise ValueError("Incomplete export")
    decisions = {}
    for row in observations:
        if row["project"] != project or row["type"] != "decision":
            continue
        key = row["id"]
        if type(key) is not int or key <= 0 or key in decisions:
            raise ValueError("Invalid or ambiguous observation ID")
        decisions[key] = row

    rules = review["rules"]
    if not isinstance(rules, list) or not rules:
        raise ValueError("Empty review")
    items = {}
    for rule in rules:
        key, text, table = rule["key"], rule["summary"], rule["table"]
        if not re.fullmatch(r"[a-z][a-z0-9_-]{0,79}", key) or key in items:
            raise ValueError("Invalid or duplicate rule")
        if not re.fullmatch(r"[\w-]+\.[\w-]+\.[\w-]+", table) or not text.strip():
            raise ValueError("Expected a table and reviewed summary")
        number, epoch = rule["id"], rule["created_at_epoch"]
        if type(number) is not int or type(epoch) is not int or epoch <= 0:
            raise ValueError("Invalid observation reference")
        if decisions[number]["created_at_epoch"] != epoch:
            raise ValueError("The observation no longer matches the review")
        when = datetime(1970, 1, 1, tzinfo=UTC) + timedelta(milliseconds=epoch)
        # Keep private narratives, prompts, paths and session metadata local.
        body = f"{text.strip()}\n\nDecision observation #{number}"
        if len(body.encode()) > 32768:
            raise ValueError("Summary exceeds the snippet limit")
        items[key] = SnippetItem(
            external_id=f"{project}/{key}",
            display_name=key,
            body=body,
            source_update_time=when.isoformat(timespec="milliseconds").replace(
                "+00:00", "Z"
            ),
            asset_links=[
                {
                    "category": "RELATED_ASSETS",
                    "asset_type": "ASSET_TYPE_UC_TABLE",
                    "asset_id": table,
                }
            ],
        )
    return [items[key] for key in sorted(items)]
