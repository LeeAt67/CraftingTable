# CraftingTable Knowledge Lexical Recall and Snippet Focus Design

Date: 2026-12-21
Status: Implemented
Requirements: [K-08, K-09](../../requirements.md)
Related design: [RAG Retrieval Quality Design](./2026-12-21-craftingtable-knowledge-rag-quality-design.md)

## 1. Intent

Quality control, the controlled AND primary route, and parallel hybrid recall
are in place, but natural-language questions still fail against a real
knowledge base that clearly contains the answer. Reproduced against the local
service with the indexed documents:

- `请介绍一下部署失败的原因` returns zero items and `lowConfidence=true`.
- `为什么部署会失败` returns zero items and `lowConfidence=true`.
- `怎么排查部署失败` succeeds, which confirms the ladder itself works.

The causes are deterministic and lexical:

1. Conversation framing (`请介绍一下`, `为什么`, `怎么`) is tokenized into
   overlapping Chinese bigrams such as `请介`, `绍一`, `为什`, `什么`, `么部`.
   These tokens enter the strict AND primary route and dilute lexical coverage.
2. The strict primary route joins every normalized token, including tokens
   whose weight is zero (stop bigrams), so a single absent stop bigram breaks
   the whole primary query even when every discriminating token is present.
3. When the primary, anchor, and adjacent-pair stages all return zero there is
   no final recall attempt, so a question phrased differently from the document
   yields an empty result instead of quality-filtered evidence.
4. `snippet` only centers on an exact full-query substring. When the question
   is rephrased, the snippet falls back to the chunk head, which can hide the
   paragraph that actually matched; short chunks that match late also lose
   their leading text because the window is not clamped back to zero.

This change fixes those four issues in the text channel and snippet
construction only. It does not change the vector channel, the quality policy,
the API shape, or the stored index.

## 2. Scope

In scope:

- Query-only normalization that replaces common Chinese interrogative and
  request-framing phrases with a separator before tokenization.
- Weighted-token AND primary route with an all-token fallback for
  stop-token-only queries.
- A controlled OR last-resort recall stage that runs only when every strict
  stage returned zero rows.
- Snippet focus on the window with the highest weighted query-token coverage.
- `RetrievalVersion` advances to `3`.

Out of scope:

- New database migrations, index rebuilds, `search_tsv` changes, or chunker
  changes.
- Embedding input changes; the hybrid vector channel keeps embedding the
  original trimmed query.
- Cross-encoder reranking, LLM judging, synonym dictionaries, or exposing any
  score or similarity value.
- Highlight markup in snippets; snippets remain plain text.

## 3. Query Filler Normalization

Add `retrieval.NormalizeQueryTokens(input string) []string`, used only for
query analysis. Indexing continues to use `retrieval.NormalizeTokens`, so the
stored `search_tsv` and `embedding_input_hash` semantics do not change.

Normalization steps:

1. Apply the existing `NormalizeText` (NFKC and case folding).
2. Replace every occurrence of a filler phrase with a single ASCII space.
   Replacement uses a separator instead of deletion so removing a phrase in
   the middle of a Chinese run cannot create a new cross-boundary bigram.
3. Run the existing `NormalizeTokens`.

Normative filler list (matched longest first, deterministic):

- Interrogatives: `为什么`, `为何`, `怎么样`, `怎么办`, `怎么`, `怎样`,
  `如何`, `什么`, `哪些`, `哪个`, `哪里`, `哪儿`, `是否`, `能否`, `可否`,
  `有没有`, `多少`.
- Request framing: `请介绍一下`, `请告诉我`, `请问`, `请帮我`, `帮我`,
  `麻烦帮我`, `麻烦你`, `能不能`, `可不可以`, `我想知道`, `我想了解`,
  `想知道`, `想了解`, `告诉我`, `介绍一下`, `介绍下`, `请介绍`, `请说明`,
  `请解释`, `请总结`, `请整理`,
  `说明一下`, `解释一下`, `总结一下`, `整理一下`, `查一下`, `找一下`,
  `看一下`, `搜一下`, `一下`.

Rules:

- Bare topical words such as `介绍`, `总结`, `整理`, `麻烦`, `数据`, `部署`,
  and `失败` are never in the list, so terms like `产品介绍` and `总结报告`
  keep their normal tokens.
- The cleaned token list is used for the text ladder, quality coverage, and
  snippet focus. `SearchResult.Query` still echoes the trimmed original query,
  and the vector channel still embeds the trimmed original query.
- A query that consists only of filler phrases normalizes to zero tokens and
  takes the existing empty-success path: no store call, no provider call,
  `retrievalMode=text`, `lowConfidence=true`.

## 4. Text Recall Ladder Update

The ladder keeps its existing order, candidate caps, and deduplication, with
three changes to token selection and the final stage.

### 4.1 Weighted-token AND primary

Let `tokens` be the cleaned normalized tokens and `weighted` the tokens with
`TokenWeight > 0`.

- If `weighted` is non-empty and `len(tokens) <= 15`: the primary query is all
  tokens in `weighted` joined with AND.
- If `weighted` is non-empty and `len(tokens) > 15`: choose up to two tokens
  from `weighted` with the existing anchor-prioritized `SelectAndTokens`
  policy and join them with AND.
- If `weighted` is empty (queries made only of stop tokens): keep the previous
  behavior and join all normalized tokens with AND.

Stop bigrams therefore no longer break the strict primary route or consume one
of the two long-query slots. Existing query constructors and quote escaping are
unchanged; every lexeme is still single-quoted with embedded quotes doubled.

### 4.2 Strict stages

The strict stages run in the existing order and each skip duplicate query
strings:

1. Primary AND with candidate budget `max(limit * 4, 50)`.
2. Anchor AND only when the primary returned zero rows and the query has
   anchors, capped at 500 rows.
3. Adjacent AND-plus-OR over weighted tokens (or all tokens when fewer than
   two weighted tokens exist), at most three evenly selected pairs, capped at
   500 rows, ordered by weighted token coverage before merging.

### 4.3 OR last resort

Only when the merged candidate list is still empty after every strict stage,
issue one controlled OR query built from the weighted tokens (or all tokens
when no weighted token exists), capped at 500 rows. Order it by weighted token
coverage with stable store order as the tie-break, then merge by `chunkId` and
truncate to the candidate budget.

The stage is skipped when its query string is empty or already attempted. It
never runs when any strict stage returned a row. Candidates from this stage go
through the existing K-05 quality layer unchanged: the relevance floor,
anchor-miss cap, stable tier reranking, exact-content dedupe, per-source limit,
and `lowConfidence` rules all still apply, so a match on one token of a
multi-token query is not automatically returned.

## 5. Snippet Focus

Snippets remain plain text. For a text-channel hit:

1. Normalize whitespace in `content` and work on runes.
2. If the content fits in 240 runes, return the whole content with no
   ellipses, even when the match is late in the chunk.
3. If longer, first keep the previous exact-phrase behavior: when the trimmed,
   whitespace-collapsed original query appears verbatim, center the window on
   that match (60 runes of leading context, clamped).
4. Otherwise choose the 240-rune window that maximizes the sum of weights of
   distinct cleaned weighted query tokens contained in it. Candidate window
   starts are `0` and `clamp(first occurrence of each weighted token - 60, 0,
   maxStart)`. Ties keep the smallest start, making the result deterministic.
5. If no weighted token occurs in the content (for example a title-only text
   hit), keep the leading window.

Vector-only hits keep the existing leading window with the `标题： ` prefix. Add
`...` before or after the window exactly when text was cut at that edge.

## 6. Compatibility and Versioning

- The HTTP request and response shapes, BFF client, front-end contract, and
  Agent tool results are unchanged.
- `domain.RetrievalVersion` becomes `3` because primary token selection,
  fallback stages, and snippet focus are observable retrieval semantics.
- `search_tsv`, chunk content, chunk IDs, and stored embedding input hashes are
  unchanged, so no migration or re-index is required.

## 7. Acceptance

1. `请介绍一下部署失败的原因` builds the weighted AND primary
   `'部署' & '署失' & '失败'`, contains no filler bigram, and matches the
   indexed deployment document with `lowConfidence=false`.
2. `为什么部署会失败` returns zero from the strict stages, then the OR last
   resort `'部署' | '署会' | '会失' | '失败'` returns the deployment document;
   the candidate matches 2 of 4 weighted tokens, passes the relevance floor,
   and keeps `lowConfidence=false`.
3. A candidate from the OR stage that matches only one of four weighted tokens
   scores 0.25, is rejected by the 0.40 relevance floor, and yields an empty
   low-confidence result.
4. The OR stage is not attempted when the primary or any strict stage returned
   rows, and duplicate query strings are skipped.
5. A filler-only query returns empty success without calling the store or the
   embedding provider.
6. A text-hit snippet centers on the densest weighted match window, keeps the
   whole content when it is 240 runes or shorter, and vector-only hits keep
   the title-prefixed leading window.
7. `RetrievalVersion` reports `3`; existing K-05, K-06, and K-07 tests remain
   green, and the knowledge service gates plus `pnpm test:knowledge` pass.
