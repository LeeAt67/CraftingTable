# CraftingTable Knowledge RAG Retrieval Quality Implementation Plan

> **For agentic workers:** Use TDD for each task: write the failing test, run
> it and confirm the expected failure, implement the smallest change, then run
> the focused and package gates. Keep all work in the current worktree and do
> not commit without explicit user approval.

**Goal:** Add deterministic retrieval quality control, controlled AND text
recall with fallback, and parallel hybrid recall to the standalone knowledge
service, and propagate the derived low-confidence signal to all consumers.

**Architecture:** Keep query analysis and safe text-query construction in
`internal/retrieval`, keep scoring/selection as pure functions in `internal/app`,
and keep database access in `internal/store`. The searcher composes these
pieces, runs text and vector recall concurrently in hybrid mode, and merges
them through the existing RRF path before quality control.

**Tech Stack:** Go 1.26, PostgreSQL `tsvector` and `pgvector`, TypeScript,
Vitest, Playwright.

**Spec:** [RAG Retrieval Quality Design](../specs/2026-12-21-craftingtable-knowledge-rag-quality-design.md)

## Global Constraints

- No database migration or storage schema change.
- No HTML/JS execution, external resources, or raw scoring fields in public
  responses.
- Every `tsquery` is constructed from normalized tokens with quote escaping.
- `mode=text` never calls the Embedding provider.
- Embedding failure degrades to text; PostgreSQL text/vector failures remain
  503.
- Do not mention internal company, project, domain, path, or model identifiers
  in repository files.
- Do not commit or push without explicit user approval.

---

### Task 1: Requirement, design, and plan

**Files:**
- Modify: `docs/requirements.md`
- Create: `docs/superpowers/specs/2026-12-21-craftingtable-knowledge-rag-quality-design.md`
- Create: `docs/superpowers/plans/2026-12-21-craftingtable-knowledge-rag-quality.md`

- [x] **Step 1:** Register K-05, K-06, and K-07 with forward and reverse document
  links.
- [x] **Step 2:** Record exact policy defaults, failure semantics, query ladder,
  concurrency proof requirement, and acceptance criteria.
- [x] **Step 3:** Keep implementation statuses proposal until all gates pass.

### Task 2: K-05 query evidence, scoring, selection, and low-confidence contract

**Files:**
- Modify: `services/knowledge/internal/retrieval/tokenize.go`
- Modify: `services/knowledge/internal/retrieval/tokenize_test.go`
- Create: `services/knowledge/internal/app/quality.go`
- Create: `services/knowledge/internal/app/quality_test.go`
- Modify: `services/knowledge/internal/app/search.go`
- Modify: `services/knowledge/internal/app/search_test.go`
- Modify: `services/knowledge/internal/domain/types.go`
- Modify: `services/knowledge/internal/httpapi/controller_test.go`
- Modify: `server/internal/knowledge/client.go`
- Modify: `server/internal/knowledge/client_test.go`
- Modify: `server/internal/knowledge/controller_test.go`
- Modify: `src/models/knowledgeContracts.ts`
- Modify: `tests/e2e/unit/docs/knowledgeEffect.test.ts`
- Modify: `apps/agent-gateway/src/tools/knowledge.ts`
- Modify: `apps/agent-gateway/src/tools/knowledge.test.ts`

**Interfaces:**
- Produces normalized text, anchor/content token weights, query analysis, and
  pure quality assessment helpers.
- Produces `domain.SearchResult.LowConfidence`.
- Produces injected `app.QualityPolicy` via `SearcherConfig`.

- [x] **Step 1:** Add failing tests for anchor/content/stop-word weights,
  title-only half credit, saturation, anchor-missing cap, strong-vector
  exemption, pure-vector noise rejection, text-hit preservation, stable tier
  reorder, exact content dedupe, per-source limit, empty/weak-head
  `lowConfidence`, and text/hybrid filtering.
- [x] **Step 2:** Run `go -C services/knowledge test ./internal/retrieval ./internal/app`
  and confirm the new tests fail for missing behavior.
- [x] **Step 3:** Implement `QualityPolicy`, pure assessment/selection, fused
  `fromText`/`fromVector` tracking, and `lowConfidence` in both text and hybrid
  result paths.
- [x] **Step 4:** Propagate `lowConfidence` to domain, BFF client, front-end
  contract, and `knowledge_search` with Skill wording. Update typed fixtures
  and add gateway assertions.
- [x] **Step 5:** Run focused Go tests, `go -C services/knowledge test ./...`,
  relevant Vitest, and `pnpm typecheck`.

### Task 3: K-06 controlled AND primary route and fallback ladder

**Files:**
- Modify: `services/knowledge/internal/retrieval/tokenize.go`
- Modify: `services/knowledge/internal/retrieval/tokenize_test.go`
- Modify: `services/knowledge/internal/app/search.go`
- Modify: `services/knowledge/internal/app/search_test.go`
- Modify: `services/knowledge/internal/store/postgres_search.go`
- Modify: `services/knowledge/internal/store/postgres_integration_test.go`

**Interfaces:**
- Produces `BuildAndTSQuery`, `BuildAdjacentAndOrTSQuery`,
  `SelectAndTokens`, and `SelectSparseTokens`.
- Consumes the searcher text-store interface; text recall may issue multiple
  bounded queries before fusion.

- [x] **Step 1:** Add failing unit tests for quoted AND generation, long-query
  anchor-prioritized selection, evenly selected adjacent pairs, short-query
  all-token AND, primary zero-result anchor fallback, insufficient-result
  adjacent fallback, duplicate suppression, 500-row cap, and stable fallback
  ordering.
- [x] **Step 2:** Run `go -C services/knowledge test ./internal/retrieval ./internal/app`
  and confirm expected failures.
- [x] **Step 3:** Implement safe query builders, token selection, fallback
  orchestration, and store limit support up to 500.
- [x] **Step 4:** Extend the optional PostgreSQL integration test to exercise a
  short AND query and fallback query without requiring extra schema.
- [x] **Step 5:** Run retrieval, app, and store tests plus package build/vet.

### Task 4: K-07 parallel hybrid recall and retrieval version

**Files:**
- Modify: `services/knowledge/internal/app/search.go`
- Modify: `services/knowledge/internal/app/search_test.go`
- Modify: `services/knowledge/internal/domain/types.go`

**Interfaces:**
- Consumes existing `TextSearch`, Embedding provider, and `VectorSearch`
  interfaces.
- Produces concurrent hybrid execution and deterministic error/degrade
  handling.

- [x] **Step 1:** Add a channel-synchronized failing test proving text recall
  and provider/vector recall are both entered before either is released.
- [x] **Step 2:** Add tests that `mode=text` and disabled embeddings never start
  vector work, embedding failure preserves text, and vector database failure
  remains an error.
- [x] **Step 3:** Implement concurrent tasks with cancellation on sibling text
  failure, buffered channels, and no provider call in text mode.
- [x] **Step 4:** Increment `domain.RetrievalVersion` for the completed
  retrieval semantics.
- [x] **Step 5:** Run focused tests and `go -C services/knowledge test ./...`.

### Task 5: Verification and status closeout

**Files:**
- Modify: `docs/requirements.md`
- Modify: this plan

- [x] **Step 1:** Run
  `go -C services/knowledge test ./internal/retrieval ./internal/app ./internal/store`,
  `go -C services/knowledge test ./...`,
  `go -C services/knowledge build ./...`, and
  `go -C services/knowledge vet ./...`.
- [x] **Step 2:** Run `pnpm typecheck`, relevant Vitest, `pnpm test:go`,
  `go build ./...`, and `go vet ./...`.
- [x] **Step 3:** Run `pnpm test`, `pnpm test:e2e`, and `git diff --check`.
- [x] **Step 4:** If `KNOWLEDGE_TEST_DATABASE_URL` is configured, run the
  PostgreSQL/pgvector integration tests; otherwise record the skip as an
  unclosed environment check.
- [x] **Step 5:** Update K-05, K-06, and K-07 to implemented only after all
  available gates pass. Summarize files, commands, and remaining environment
  gaps without committing or pushing.
