# Nemotron cross-session recall | Claude-Mem 0.1.0

**46 of 48 codes returned exactly with Claude-Mem retrieval.** The same local
Nemotron model returned 3 with only the three latest records and 0 without notes.
The retrieval task deliberately requires information absent from model training.

## What the demonstration proves

A NeMo WorkflowBuilder saves synthetic deployment records through a registered
memory provider. That builder closes. A second builder retrieves the records
from disk. The harness passes those results to Nemotron through llama.cpp.
NeMo controls the memory lifecycle. The harness controls when to search.
The model supplies the final answer. No personal data or cloud inference is used.

| Context per question | Exact responses | Total prompt tokens |
|---|---:|---:|
| Empty | 0/48 | 2,196 |
| Last three saved records | 3/48 | 4,020 |
| Claude-Mem, up to three matches | 46/48 | 2,783 |

All 48 targets ranked first. Median retrieval was 34.09 ms and p95 was 42.14 ms,
including bridge startup. Nemotron answered UNKNOWN for two approval tickets,
harbor (092194) and birch (386728), even with the correct note present.

## Where retrieval breaks down

A separate 144-query test held the 48 records constant and changed the wording.
Each query has one correct record. MRR@3 averages reciprocal rank, scoring
a miss outside the top three as zero.

| Query style | First hit correct | Target in top three | MRR@3 |
|---|---:|---:|---:|
| Exact terms | 48/48 | 48/48 | 1.000 |
| Full question, original terms | 48/48 | 48/48 | 1.000 |
| Synonyms, service name preserved | 12/48 | 36/48 | 0.458 |

For example, “atlas incident channel” becomes “atlas outage room”. The service
still matches, but the field loses its lexical signal. This is a useful next
test for embedding-based reranking. The four fields per service make 25% top-one
accuracy consistent with choosing among those four without distinguishing them.

## Reproduction and scope

- Claude-Mem 17.13.0 at 8f94cbf3812d801a9bf11f58acf524782e88a51b plus this provider.
- NeMo Agent Toolkit Core 1.10.0, Python 3.12.15, Bun 1.4.4, macOS arm64.
- NVIDIA Nemotron 3 Nano 4B Q4_K_M via llama.cpp build 12359.
  Model SHA-256: `be5d9a656a51922f24f1f09a759cebb694e1f5d9728bf0ef9f8c972c5a0b5ef2`.
- Seed 17, 12 service names × 4 fields. Every shuffled record gets one question.
  The recent baseline has access to exactly three answers. Temperature 0,
  reasoning disabled, 48 output-token limit. Responses must match after stripping
  surrounding whitespace. Each request uses fresh messages.
- Run [the instructions](README.md) and compare [144 generation outputs](results.json)
  and [144 retrieval results](retrieval.json). Timing and generation can vary.

This is a small synthetic persistence and lookup test. It does not measure general
agent productivity, autonomous tool choice, large-corpus performance, NVIDIA
GPU throughput, NIM serving or superiority over another memory provider.

The first report records retrieval rank and each model output. Its benchmark
script used the same JSON key for retrieved text and the final model arm. The
current script retains the text separately as `notes`. This reporting-only change
changes the script hash. The independent retrieval report includes the hit texts.
