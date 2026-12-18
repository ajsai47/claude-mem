# What does a fresh session recover?

This local diagnostic compares history selection strategies for the same
Nemotron model. Each synthetic project goes through five separate sessions.
An initial rollout works, a retry fails and succeeds after intervention, a
replacement gets approved, a later proposal is rejected, and an unrelated
documentation check finishes. At evaluation time the original process is gone.

## Run

From an installed Claude-Mem checkout with Bun, Python 3.12 and llama.cpp
available, change into `scripts/eval/session-learning`. Use the
[Nemotron 3 Nano 4B Q4_K_M weights](https://huggingface.co/nvidia/NVIDIA-Nemotron-3-Nano-4B-GGUF)
from revision `ba223d14e45525f7fae81db77ea8cabeb2fc6c25`. Verify SHA-256
`be5d9a656a51922f24f1f09a759cebb694e1f5d9728bf0ef9f8c972c5a0b5ef2`.
The observed configuration used macOS arm64, Bun 1.4.4 and llama.cpp b12359.
Run the following with the model path substituted. On a shared machine use
the local heavy-job scheduler for the shell scripts.

```sh
bun test learning.test.ts
node ../../../node_modules/typescript/bin/tsc --noEmit -p .
bash run.sh /absolute/path/to/nano.gguf
# Use the temporary directory printed at startup.
python3 report.py /path/to/run
```

Open the generated index.html locally. The JSONL records include synthetic
model input, model output and answer-stage token counts. Use fresh directories
for independent runs. Keep only the reports and synthetic JSON for sharing.

## Optional comparison

Create a dedicated Python environment outside the checkout. The setup step
downloads the two embedding resources. Inference runs on loopback.

```sh
python3.12 -m venv /tmp/session-baseline
. /tmp/session-baseline/bin/activate
python -m pip install mem0ai==2.2.1 fastembed==0.10.0 qdrant-client==1.20.1
export FASTEMBED_CACHE_PATH="$HOME/.cache/session-eval-embeddings"
python -c 'from fastembed import TextEmbedding,SparseTextEmbedding; TextEmbedding(model_name="BAAI/bge-small-en-v1.5"); SparseTextEmbedding(model_name="Qdrant/bm25")'
bash run.sh /absolute/path/to/nano.gguf /path/to/run
python report.py /path/to/run
```

The second pass reads completed records, never replays observer inputs and
runs Mem0 OSS in a separate process for writing and reading. Mem0 uses a
different user ID per project, local Qdrant, BGE small English embeddings and
up to three matches. Compare extraction using local Nemotron with direct
storage of the same tool output. Optional spaCy components are absent.
This is one configuration of each system. No hosted Mem0, Zep or GPU runs.

## Boundaries and scoring

- Synthetic Bash results enter the real SessionManager queue. The real
  OpenAI-compatible provider and response processor create observations.
  A finite iterator stops after one tool turn per session. The harness replaces
  the editor and HTTP hook transport. It never saves a hand-authored memory.
- Every question starts a clean chat. Each project contributes seven questions.
  The same query, prompt and scoring apply to all strategies. The application
  decides when to retrieve. The model does not train or update its weights.
- Full raw history and the three latest events are controls. SQLite uses
  FTS5 OR and BM25, up to three records. CMEM uses local SessionSearch, up to
  three observations, or the first match and one neighbor each way through
  TimelineService. Full CMEM uses all observations in time order. None of
  these is a full installed agent with all search and context options enabled.
- Extra strategies compare a model-generated summary of literal source spans
  for raw and captured histories. The compiler has no access to test questions
  or answers. A literal match proves source support for the words, not their
  interpretation. These are experiments, not shipped defaults.
- Target labels come from the same scenario specification as the fixture,
  separately from the observer prompt. Answers use trimmed case-insensitive
  equality. The reason_phrase field separately counts expected phrases within
  longer answers. Handoff JSON must pass an offline gate requiring the right
  channel, approval ID and prerequisite. Generated instructions never execute.
  The absent-owner question rewards UNKNOWN. Capture costs are additional.
- This is a development set of four related cases with correlated questions.
  The JSON handoff gate and evidence experiment were developed during this
  investigation. Before making comparative claims, freeze the approach,
  use unseen scenarios, vary event order and wording, repeat across seeds,
  match token budgets and measure actual task outcomes.

The decision handoff arm reads the core evidence projection from captured
observations. It can abstain when capture omits a transition or successful
procedure. See [paired benchmarks](retrieval/README.md) for the larger
retrieval and Nemotron comparison and [the worker tool](../../../docs/memory-handoff.md)
for usage and limits.
