# Paired retrieval and local Nemotron answers

Use two empty working directories outside the checkout. Scripts use relative
file names. Keep these directories separate from personal memory. This is a
controlled retrieval experiment on identical text, with inference disabled
for ingestion. It isolates ranking from the cost and quality of extraction.
For the separate observer and Mem0 extraction experiment see [the session
runner](../README.md).

## Setup

Use Bun, Python 3.12 and a dedicated environment with the [parent
dependencies and prepared FastEmbed cache](../README.md). Export an absolute
FASTEMBED_CACHE_PATH. Install Go, PostgreSQL 18 with pgvector and llama.cpp.
Include PostgreSQL's bin in PATH. Run as a regular user. The Zep driver
uses a private, Unix socket only temporary database. The server stops on exit.
Apply the machine's heavy workload wrapper to builds and benchmark commands
where available. Never wrap a second time.

From this directory, with the environment active, set MODEL to the absolute
path of the pinned Nemotron checkpoint in the parent instructions.

```bash
set -eu
root=$PWD
base=$(mktemp -d)
mkdir "$base/fresh" "$base/public"
git clone --depth 1 --branch v0.27.2 https://github.com/getzep/zep.git "$base/zep"
(cd "$base/zep" && go build -p 3 -o "$base/zep-search" "$root/zep.go")
cd "$base/fresh"
cp ../zep-search .
python "$root/new_cases.py" 11170440788798565253 > frozen.txt
bash "$root/lane.sh"
bash "$root/generate.sh" "$MODEL"
python "$root/paired.py"
cd "$base/public"
cp ../zep-search .
curl -fL https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/resolve/98d7416c24c778c2fee6e6f3006e7a073259d48f/longmemeval_oracle.json -o oracle.json
python "$root/freeze.py" oracle.json > frozen.txt
bash "$root/lane.sh"
python "$root/paired.py"
```

Use new directories for independent runs. Cached results are only valid for
identical inputs and code. Compare frozen.txt before scoring. The seed now
defines a development set. Use a new seed and freeze new templates for a
new blind trial. Model pretraining exposure is unknown.

## Scope

* Synthetic data has 60 fictional projects with six ordered events and five
  correlated questions per project. All 360 records share one search pool to
  test project confusion. The one gold session is the change or recovery
  record, even when other records mention a value. There is one accepted
  transition per project. These cases cannot establish multi-hop reasoning.
* [LongMemEval](https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned)
  uses all 470 non-abstention questions against 940 pooled unique sessions
  from the oracle file. Remove annotations and keep role and content.
  IDs give stable ordering, not real event time. This is a modified retrieval
  task, unsuitable for leaderboard or answer-accuracy comparisons.
* SQLite uses FTS5 OR BM25. Dense uses exact cosine against normalized mean
  BGE-small-en-v1.5 embeddings of 1,400-character blocks. CMEM and the old
  reciprocal rank fusion control use the same first 100 candidates per leg.
  The experiment imports core ranking functions directly. It bypasses the
  installed worker, its normal candidate generation and session capture.
* Mem0 OSS 2.2.1 adds one record per session with infer=False and searches
  Qdrant locally. [Zep CE 0.27.2](https://github.com/getzep/zep/tree/v0.27.2)
  runs its PostgreSQL MemoryDAO similarity search over pre-indexed messages.
  Each gets the same vectors. Expect correlated results. Neither hosted
  offerings nor Graphiti, rerankers or alternative configurations are tested.
* scores.json stores [count, mean recall@1, @3, @10] in percent. Recall is
  the fraction of distinct gold session IDs found per question. pairs.json
  retains unrounded results. Check both wins and losses.
* Synthetic generation uses the first three records in chronological order.
  The separate brief arm uses at most 650 characters of handoff evidence
  or falls back to CMEM's three records if empty. Identical prompts within
  one query share one completion. generation.jsonl records origin and input
  tokens. grade.py checks case-insensitive trimmed exact matches. Token totals
  are logical prompt usage per strategy, excluding capture and indexing.

paired.json includes percentage point differences with descriptive 95%
percentile bootstrap intervals from 10,000 resamples of 60 whole projects
or 470 public questions. Shared sessions and repeated templates limit
independence. No correction for multiple comparisons. Treat category findings
as exploratory.

The arm named `rrf` is the default Claude-Mem ranker. The `cmem` arm is
the experimental policy enabled in the worker with
`CLAUDE_MEM_ADAPTIVE_RANKING=true`. Both use the same inputs. The default
was retained after observing a regression at three results.

For the separate production search replay, use the [product runner](../../README.md)
with the same model, English data and a fresh data directory for each
configuration. Use both values of the flag. The paired local run reused
previously indexed document vectors after comparing titles and narratives
against the loaders. The control was 84bd8ce with only the asynchronous
status fix in the evaluator.

```sh
# From the repository root
for policy in false true; do
  for dataset in memsearch locomo; do
    CLAUDE_MEM_DATA_DIR=$(mktemp -d) CLAUDE_MEM_ADAPTIVE_RANKING="$policy" \
      bun scripts/eval/search-fusion-eval.ts --dataset "$dataset" --pair en-en --arm product
  done
done
```

## Reproduce the scoped state comparison

The first set is now development data. Keep the original seed and run the
same commands again with the following environment set before any lanes.
Use a separate checkout of 75a363a as the old adaptive comparator.

```bash
# Before the cd into the first working directory, after setting base and root
export CMEM_BASELINE_DIR="$base/previous"
git -C "$root" worktree add --detach "$CMEM_BASELINE_DIR" 75a363a
ln -s "$(git -C "$root" rev-parse --show-toplevel)/node_modules" "$CMEM_BASELINE_DIR/node_modules"
```

For the second 300 questions, after generating the original and public results

```bash
mkdir "$base/revisions"
cd "$base/revisions"
cp ../zep-search .
python "$root/revisions.py" 14769167994585139787 > frozen.txt
bash "$root/lane.sh"
bash "$root/generate.sh" "$MODEL"
python "$root/paired.py"
```

The second generator has two accepted changes, a rejected proposal on
either side of the second change, an unsuccessful attempt, a recovery and
an unrelated event. Each of 60 new projects contributes five questions.
The gold source for the immediate predecessor is the second change.
Other sources can also contain that value. All records in the synthetic
benchmark share one namespace. Chronological sorting uses insertion order.
The same prompts, code-only answer scoring, budgets and comparator settings
apply to both sets. The added previous.json arm gives the old adaptive
policy the same candidate lists as the new one. The original ranker uses
the name rrf, the revised experiment uses cmem. A second checkout's code
is executed, so use a trusted source only.

For a direct check of both state answers count a project only when the
current and prior answers are both correct. This is stricter than averaging
the two. Check each set separately before pooling across the two generators.

## Multi-step chains and project isolation

Use the previous instructions with a baseline checkout of 7119207, the
policy immediately before the chain changes. Use three fresh directories
with zep-search in each. Run the original and revisions generators with
their original seeds, then the third generator in its own directory.

```bash
python "$root/chains.py" 15934174747725381726 > frozen.txt
bash "$root/lane.sh"
bash "$root/generate.sh" "$MODEL"
python "$root/paired.py"
python "$root/isolation.py"
```

Run isolation.py after grading each of the three sets. It validates the
owner of the target source against the question, then counts questions with
a different owner among the first three records and checks how many projects
got all state questions right. This is a relevance diagnostic within an
authorized shared pool. It does not test tenant authentication or ACLs.
The old and new sets have one or two accepted changes. The third has 30
pairs of sibling names, a common starting value, three applied changes, a
rejected proposal, failed and successful repairs, and a documentation event
per project. The earlier question asks for the value two revisions back
instead of a reason code. Some changes use prose outside the parser's
coverage. Same-prompt reuse and grading remain unchanged.

For the third set, use the isolation.json intervals for answer comparisons.
They bootstrap 30 entire sibling pairs instead of the 60 individual
projects used by paired.py. Report the two development sets separately.

## Four revisions and compact decision context

Use a trusted checkout of 4fe07ae as CMEM_BASELINE_DIR. Keep the three
earlier seeds and run every lane from a clean directory. For the fourth
directory copy in the same zep-search executable and run

```bash
python "$root/paths.py" 4365869875696719104 > frozen.txt
bash "$root/lane.sh"
bash "$root/generate.sh" "$MODEL"
python "$root/paired.py"
python "$root/isolation.py"
```

The fourth cohort has 60 projects in 30 pairs. Each has four accepted
changes, a change to a separate subject, a rejected proposal and a recovery.
Some return to the starting setting. The earlier question asks about three
revisions back. The older cohorts form the development replay.

The primary answer arm is cmem_context. It uses the same three ranked
observations as cmem. When the core can identify a single supported field
it passes that field with its source trail to Nemotron, otherwise it passes
the unchanged raw context. Compare cmem for raw ranking, cmem_brief for the
broader handoff, previous for the prior adaptive source and rrf for default
Claude-Mem. All generation arms share one downstream prompt. No reader or
ranker takes labels as input. Source numbers refer to one-based positions
in the serialized documents dictionary. The isolation audit checks each
projected value against its cited record and verifies that all sources
belong to the requested project and the top three. A citation can be
literal and still be the wrong revision.

Use context_pair from isolation.json for the primary arm's paired
intervals, which group sibling projects together. The older paired.json
uses individual projects. The NeMo workflow smoke test is separate from
these top-three comparisons, which exercise the core helpers directly.

## Fifth cohort and prior decision context

Set CMEM_BASELINE_DIR to a trusted checkout of f6aa7ff with dependencies
installed, following the same setup as above. Use fresh directories for
all five cohorts. The previous_context arm calls the prior checkout's
ranking and field extraction functions on the same candidate lists.
Previous is its raw ranking. Both paths use the unchanged model prompt.
For the fifth directory with the same zep-search executable run

```bash
python "$root/returns.py" 13605676745940196307 > frozen.txt
bash "$root/lane.sh"
bash "$root/generate.sh" "$MODEL"
python "$root/paired.py"
python "$root/isolation.py"
```

The fifth generator creates 30 pairs of similarly named projects.
All projects reuse at least one value. Overlapping subject names compete
with the requested setting. Every project has four changes, two updates
to a different setting, one declined change, and a failed then successful
repair. Questions ask for current and prior values, a value two or three
changes back, the latest ticket, and a repair. groups.json records which
transition wordings were used and whether the latest value was reused.
It is only for analysis after generation.

Check context_pair in isolation.json for uncertainty. Both projections
are checked against their own top three records. This verifies literal
support and ownership. A value may match by coincidence when repeated,
so also compare the final cited source with the specified source in
labels.json. This is a stricter check than exact string accuracy.
