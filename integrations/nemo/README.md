# Claude-Mem for NVIDIA NeMo Agent Toolkit

An Apache-2.0 community provider for NeMo Agent Toolkit 1.10.0. It registers
`claude_mem` through the `nat.components` entry point and implements
`MemoryEditor`. NeMo's built-in add, get and delete tools work with it.
No Claude account, hosted worker or model key is required.

## Run from source

Tested on macOS arm64 with Python 3.12.15 and Bun 1.4.4. Requires POSIX file
locking. From the Claude-Mem checkout with Node, npm and Bun installed:

```sh
npm install --ignore-scripts --no-audit --no-fund --no-package-lock
cd integrations/nemo
python3.12 -m venv .venv
. .venv/bin/activate
sh build.sh
python -m pip install '.[test]'
nat info components -t memory
python -m pytest -q test_provider.py
python retrieval.py /tmp/recall.json
python benchmark.py --out /tmp/timing.json
```

Build the bridge before packaging. To distribute the provider run
`python -m pip wheel --no-deps -w dist .` after `sh build.sh`.
The wheel embeds the Bun bridge. A wheel recipient needs Bun on PATH and Python,
and can skip npm, the checkout and the bridge build. Install with
`python -m pip install ./claude_mem_nat-0.1.0-py3-none-any.whl pytest==9.2.0`.
Run the bundled tests and demo from the extracted review directory.

## Connect a workflow

Merge [example.yml](example.yml) into an existing workflow and expose the two
functions to its agent. The host must bind identity. Replace the fixed demo
user with NeMo's trusted `user_id_resolver` in a shared process. Never let a
prompt choose the identity. The provider requires one project per configuration
and one user per write batch. The optional `delete_memory` tool deletes **all**
records for that project and user. Keep deletion under application control.
See [NVIDIA's provider interface](https://docs.nvidia.com/nemo/agent-toolkit/latest/extend/memory.html).

The bridge runs Claude-Mem SessionStore and SessionSearch against a separate
SQLite database per hashed project/user pair. The default root is
`~/.claude-mem-nat`. Use a private directory controlled by the service account.
A POSIX lock serializes operations per scope. Storage is plaintext. Built-in
redaction applies to text, tags and metadata string values. Keep credentials out
of keys and identifiers. Delete removes the active scope directory, not backups.
No personal worker, sync, cloud account or model is used for storage.

This preview stores explicit NeMo items. Memory text takes precedence over a
conversation, otherwise turns become one searchable note. Claude-Mem may merge
duplicate observations. Search returns up to 100 hits and uses lexical matching.
Each operation starts a short-lived Bun process. This demo does not enable
automatic transcript capture, vector search or enterprise access controls.

## Run Nemotron locally

Install llama.cpp with `llama-server` on PATH (tested build 12359, b1b770d90).
Review [NVIDIA's model card and license](https://huggingface.co/nvidia/NVIDIA-Nemotron-3-Nano-4B-GGUF).
The weights are separate from this package. Download once, about 2.84 GB:

```sh
curl -fL 'https://huggingface.co/nvidia/NVIDIA-Nemotron-3-Nano-4B-GGUF/resolve/ba223d14e45525f7fae81db77ea8cabeb2fc6c25/NVIDIA-Nemotron3-Nano-4B-Q4_K_M.gguf' -o nano.gguf
bash demo.sh "$PWD/nano.gguf" 3 /tmp/demo.json
bash demo.sh "$PWD/nano.gguf" 48 /tmp/full.json
```

The script checks the model digest, starts a temporary loopback server, runs the
comparison and stops the server. Each output line gives the lookup, expected
code and three answers (no notes, recent notes, retrieved notes). Results include
exact responses, token usage and timings. The three-question run is a smoke test.
Use all 48 for comparison. On shared machines, follow local workload scheduling.

See [the evaluation report](REPORT.md) and raw results for scope and limitations.

## Decision context for Nemotron

Opt in on a memory configuration with `decision_context: true`. With the
bridge rebuilt, run this small end-to-end smoke test from this directory.

```bash
sh build.sh
bash demo.sh "$PWD/nano.gguf" decisions /tmp/decisions.json
```

Five synthetic events are saved through NeMo. A new workflow asks for
the current gateway and three previous revisions using the registered
provider. The script sends the retrieved context to the local model.
Results include source IDs for each response.

For supported questions the provider checks up to 64 recent observations
inside the existing user and project database. It can return one derived
MemoryItem tagged `decision-context` with a JSON record. The field
`recorded` is the selected historical value, ticket or reason. The
`sources` list goes from the latest linked change to the transition
supporting the selected field. Source IDs are local to this database.
No new memory is written during retrieval. Read derived data as an
untrusted account of previous events, and verify the live system before
acting.

If the question is unsupported or the evidence is ambiguous, the provider
uses normal lexical search. An empty lexical result is possible. This mode
does not make free-text labels an access control mechanism. Keep binding
the correct user and project in the application. See
[the shared-record evaluation](../../scripts/eval/session-learning/retrieval/README.md)
for the separate controlled top-three experiment.
