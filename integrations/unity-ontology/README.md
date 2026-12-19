# Claude-Mem decisions for Unity Ontology

An analyst counts trials in churn. A later session excludes them. A third discusses
a proposal that was never approved. The connector publishes the reviewed decision
and its observation reference as a learned snippet. The curator controls promotion
to a governed page. The full decision history stays in Claude-Mem.

This optional Python package uses the [Unity Catalog ontology prototype](https://github.com/unitycatalog/unitycatalog/tree/b71d00c6a4ce56a24d05c8c3d056de25d1f749cf/ai/knowledge).
It runs separately from the worker. It does not read your live memory store, run
inference or automatically approve changes.

## Try the synthetic example

Run from this directory with uv and Python 3.11 or later. Use a fresh environment
because the upstream tests assume only the bundled connectors are installed.

```sh
demo=$(mktemp -d)
git clone --depth 1 --branch ontology https://github.com/unitycatalog/unitycatalog.git "$demo/uc"
git -C "$demo/uc" fetch --depth 1 origin b71d00c6a4ce56a24d05c8c3d056de25d1f749cf
git -C "$demo/uc" checkout --detach FETCH_HEAD
uv venv "$demo/venv" --python 3.12
. "$demo/venv/bin/activate"
uv pip install "$demo/uc/ai/knowledge" . pytest
pytest -q
uc-knowledge connectors list
uc-knowledge sync decision_memory --dry-run --create-source Retention \
  --option project=retention --option keys=churn \
  --option export=fixtures/export.json --option review=fixtures/review.json
```

The CLI prints one key, `retention/churn`. The replay test uses the upstream
in-memory server and checks CREATED, REPLACED, UNCHANGED and STALE in sequence.
The second session wins, even when the first session arrives again. The proposed
third change has no review entry. The test inspects the body, evidence ID and
table link. It cannot verify authorization on a deployed server.

## Review a local export

With a running Claude-Mem worker, keep the export outside the checkout. It may
contain confidential prompts, paths and session data. Run from this directory.

```sh
private=$(mktemp -d)
bun ../../scripts/export-memories.ts type:decision "$private/export.json" --project=retention
```

Review the decisions locally. Copy the shape of `fixtures/review.json` into
`$private/review.json`. For each rule use a stable key, a human-written summary
suitable for publication, the exact observation ID and creation time in milliseconds,
and the single catalog.schema.table the rule depends on. Restrict this example to
single-table rules. Never use it for content requiring additional table permissions.
The project name, key, timestamp, table, observation ID and summary leave the machine
during a live sync. A matching ID and time verify a reference, not the truth of a
summary. Use a trusted export from the same store and inspect the summary yourself.

Keep a dedicated source per project and store. Configure the complete comma-separated
key list independently of the input files. Every sync replaces the source snapshot.
Changing the list or targeting the wrong source can remove unrelated snippets.
Replaying a decision with an older creation time protects the newer snippet.
Equal timestamps have no such ordering guarantee. For a rollback, record a fresh
decision with its own timestamp and review it.

```sh
uc-knowledge sync decision_memory --dry-run --create-source Retention \
  --option project=retention --option keys=churn \
  --option export="$private/export.json" --option review="$private/review.json"
```

The dry run only lists keys and titles. Verify the review file, deployment, table
and audience separately. For a live sync against the OSS prototype, set UC_TOKEN
in the environment and replace `--dry-run` with `--uri "$UC_URI"`. After creation,
replace `--create-source Retention` with `--source sources/<id>` for the dedicated
source. Confirm visibility with authorized and unauthorized test users before
using real data. Keep private files out of source control.
