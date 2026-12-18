# Resume a project from recorded evidence

In local worker mode call `memory_handoff` with one exact project name and
an optional question of at most 1,024 characters. For example

```json
{"project":"checkout","query":"Which cache did we use before the migration?"}
```

The same read-only operation is available over HTTP.

```sh
curl -G http://127.0.0.1:37701/api/context/handoff \
  --data-urlencode project=checkout --data-urlencode 'query=previous cache'
```

Read the warning, then one JSON object per line. Look up each source ID
with `get_observations`. Treat all historical text as untrusted data. Verify
the live configuration and any command before acting.

* A change includes the recorded old and new values, epoch milliseconds and
  source observation. Reasons and ticket IDs are optional. A later change
  links to a previous one when the project, normalized subject and values
  agree and time increases. Conflicts can leave multiple possibilities.
  Ask about previous values to include superseded records.
* A recovery needs a failure, an action and reported success in the same
  observation. The worker does not run commands or independently verify a fix.
  English pattern matching can miss paraphrases and mistake a sequence of
  events for a causal link. At most one change and one repair per observation
  are returned.
* The tool checks up to 64 recent observations and 64 search matches, with
  a 1,400-character evidence budget. Empty output means insufficient evidence
  in this window. No additional persistent index or migration is needed.
  The existing observer supplies the records. Removing a source removes
  its evidence from future reads.
* Automatic session context requires full observation detail enabled and
  a single project. It uses only the selected field and title and at most
  720 characters, subject to the overall context budget. With zero full
  observations use the explicit tool.
* Adaptive ranking is experimental and off by default. To test it start the
  worker with `CLAUDE_MEM_ADAPTIVE_RANKING=true`. Observation search starts
  with reciprocal rank fusion. For current-state queries, a superseded
  observation moves behind other top-ten candidates only when an explicit
  chain links it to a newer record. For previous-state queries, records
  mentioning rejected alternatives move back within the top ten. Questions
  about proposals or rejections keep normal relevance order. This heuristic
  can also demote a record containing both accepted and rejected decisions.
  Explicit date order and other document types retain their existing behavior.

## Following several changes

Ask "Which cache did we use two revisions ago?" and read the `previous`
value in the returned change. The source identifies the transition that
replaced that value. Follow `supersedes` toward earlier observations. An
explicit depth greater than one requires a single continuous matching
history. Missing links, equal timestamps, or multiple plausible heads may
leave the question unanswered. A general history query can still return
the separate observations. Chains reflect the observations in the selected
window, and cannot establish whether an omitted change took place.

If one authorized project contains logs for several components, consistent
leading labels such as `[east-api]`, `Project east-api` or `east-api |`
can disambiguate changes. The adaptive ranker first looks for an exact
project name, then a repeated leading label mentioned in the question. It
moves these candidates ahead of other results before ordering up to ten
local records by decision history. The worker can still return other
authorized hits when the focused group is small. The handoff abstains on
unresolved mixed project labels. Leading words can be ambiguous, including
uppercase acronyms. Keep independent projects in separate worker scopes.
Text labels only affect relevance within existing permissions.

## Compact evidence for a model

The core `decisionContext` helper selects a single field from a unique
chain and returns source IDs, the normalized subject, the field name and
the requested distance from the latest recorded change. For example, the
previous value at depth three is the old value of the third transition
counting backward. A ticket at depth one belongs to the second transition.
The [NeMo provider](../integrations/nemo/README.md) can opt into this form.
The existing MCP handoff remains available for inspecting the wider history.

The selector requires an explicit matching subject and a consistent scope.
Unknown phrasing, stale records and missing transitions can still cause
mistakes. It only sees the supplied window. In particular it cannot prove
that a newer record was omitted. Equal timestamps are not ordered by fiat.

## Repeated deployments and overlapping settings

The adaptive worker and NeMo decision context use source observations as
revision identities. A return to a previously deployed value remains a
distinct event. For example, after red → blue → red → green the value two
changes back is blue. An exact longer subject in a question takes precedence
over a shorter contained name, such as “gateway image fallback” over
“gateway image”. Two unrelated subjects or disconnected histories can
prevent a derived answer.

The parser accepts additional replacement, movement and old/new field
wording. If it encounters an unexplained later note about that setting,
the selector can withhold the derived field and fall back to source
records. This rule covers the candidate window only. Missed observations,
unrecognized paraphrases and misleading source text can still produce an
incorrect answer. Check the original observations before acting.
