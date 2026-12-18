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
