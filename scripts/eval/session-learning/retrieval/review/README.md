# Audit the Nemotron decision-memory example

Run `python3 audit.py` with Python 3.12. The script uses only the standard
library. It rebuilds the five synthetic fixtures in temporary directories,
checks the input and output hashes and recalculates exact matches, project
mixing and source attribution. It rescores saved outputs. To rerun inference
follow [the full benchmark instructions](../README.md) with the seeds in
[manifest.json](manifest.json). The baseline is f6aa7ff. Each JSONL row holds
one question ID, six answers, the top three document IDs for four retrievers
and, if available, a projected field and its cited document IDs. A null
field means the context arm passed through the raw top three.

| Local strategy | Development / 1,200 | Held out / 300 |
|---|---:|---:|
| Claude-Mem decision context | 1,181 | 191 |
| Previous decision context | 1,042 | 122 |
| Same retrieval with raw records | 940 | 169 |
| Mem0 OSS direct | 616 | 101 |
| Zep CE similarity | 570 | 66 |
| SQLite FTS5 | 466 | 64 |

The first four files in the manifest informed development. The final
cohort, returns.jsonl, was generated after freezing the policy. Its 30
pairs of similarly named projects share starting values. Each project
has four accepted changes, repeated values, overlapping setting names
and five questions. The most recent value was reused in 37 projects.
Claude-Mem answered 59 of 111 state questions correctly in those projects.
It answered 48 of 69 in the others. Eleven projects got all three state
answers right. The selector emitted 54 fields, with 12 citations to the
wrong transition. One of those still returned the correct string.
The other 246 questions used raw records. A literal match cannot prove
which revision a value belongs to.

The revised retriever returned three records for every question and
no other project appeared in those results. This measures relevance
inside a synthetic pool with explicit labels. It does not test access
control. These application-level measurements apply to this local
Nemotron 3 Nano 4B Q4_K_M configuration and these fixtures. They do
not establish model quality, a market ranking or performance of hosted
memory services.
