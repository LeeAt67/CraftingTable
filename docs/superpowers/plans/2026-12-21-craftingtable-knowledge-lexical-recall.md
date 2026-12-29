# CraftingTable Knowledge Lexical Recall and Snippet Focus Plan

> **For agentic workers:** Use TDD for each task: write the failing test, run
> it and confirm the expected failure, implement the smallest change, then run
> the focused and package gates. Keep all work in the current worktree and do
> not commit without explicit user approval.

**Goal:** Make natural-language questions reliably recall relevant chunks in
the text channel without weakening quality control, and focus snippets on the
best matching evidence.

**Architecture:** Keep query normalization and safe `tsquery` construction in
`internal/retrieval`, keep ladder orchestration and snippet focus in
`internal/app`, and keep SQL access unchanged in `internal/store`. The quality
policy remains the only gate that decides which candidates are returned.

**Tech Stack:** Go 1.26, PostgreSQL `tsvector`, TypeScript, Vitest, Playwright.

**Spec:** [Lexical Recall and Snippet Focus Design](../specs/2026-12-21-craftingtable-knowledge-lexical-recall-design.md)

## Global Constraints

- No database migration, index rebuild, chunker change, or `search_tsv` change.
- No embedding input change; the vector channel still embeds the trimmed
  original query.
- Every `tsquery` is constructed from normalized tokens with quote escaping.
- The OR last resort runs only when every strict stage returned zero rows.
- No score, similarity, or rank is exposed in any public response.
- Do not mention internal company, project, domain, path, or model identifiers
  in repository files.
- Do not commit or push without explicit user approval.

---

### Task 1: Requirement, design, and plan

**Files:**
- Modify: `docs/requirements.md`
- Create: `docs/superpowers/specs/2026-12-21-craftingtable-knowledge-lexical-recall-design.md`
- Create: `docs/superpowers/plans/2026-12-21-craftingtable-knowledge-lexical-recall.md`

- [x] **Step 1:** Register K-08 and K-09 with forward and reverse document
  links.
- [x] **Step 2:** Record the filler phrase list, ladder ordering, snippet
  window rules, version bump, and acceptance criteria.
- [x] **Step 3:** Keep implementation statuses as proposal until all gates
  pass.

### Task 2: Query filler normalization

**Files:**
- Modify: `services/knowledge/internal/retrieval/tokenize.go`
- Modify: `services/knowledge/internal/retrieval/tokenize_test.go`
- Modify: `services/knowledge/internal/app/search.go`

- [x] **Step 1:** Add failing tests for filler removal with separator
  replacement (`请介绍一下部署失败的原因`, `为什么部署会失败`,
  `怎么排查部署失败`), mixed English queries, preserved topical words
  (`产品介绍`), and filler-only queries normalizing to zero tokens.
- [x] **Step 2:** Implement `NormalizeQueryTokens` with a longest-first
  ordered phrase list and switch `Searcher.Search` query analysis to it.
- [x] **Step 3:** Run `go -C services/knowledge test ./internal/retrieval ./internal/app`.

### Task 3: Weighted AND primary and OR last resort

**Files:**
- Modify: `services/knowledge/internal/app/search.go`
- Modify: `services/knowledge/internal/app/search_test.go`
- Modify: `services/knowledge/internal/domain/types.go`

- [x] **Step 1:** Add failing tests that the short-query AND primary uses only
  weighted tokens, long-query selection draws from weighted tokens, the OR
  last resort runs only when all strict stages return zero, duplicate query
  strings are skipped, and OR candidates are still filtered by the quality
  floor.
- [x] **Step 2:** Implement weighted-token primary selection, OR last-resort
  orchestration with coverage ordering, and `RetrievalVersion = "3"`.
- [x] **Step 3:** Run `go -C services/knowledge test ./internal/retrieval ./internal/app`.

### Task 4: Snippet focus

**Files:**
- Modify: `services/knowledge/internal/app/search.go`
- Modify: `services/knowledge/internal/app/search_test.go`

- [x] **Step 1:** Add failing tests that long content centers on the best
  weighted match window, short content is returned whole, ties choose the
  earliest window, and vector-only hits keep the title-prefixed leading window.
- [x] **Step 2:** Implement weighted-window snippet focus and pass the cleaned
  query terms into it while keeping the exact full-query match path.
- [x] **Step 3:** Run `go -C services/knowledge test ./internal/app`.

### Task 5: Verification and status closeout

**Files:**
- Modify: `docs/requirements.md`
- Modify: this plan

- [x] **Step 1:** Run
  `go -C services/knowledge test ./...`, `go -C services/knowledge build ./...`,
  and `go -C services/knowledge vet ./...`.
- [x] **Step 2:** Run `pnpm test:knowledge`, `pnpm typecheck`, `pnpm test`,
  `go build ./...`, `go vet ./...`, `pnpm test:go`, and `git diff --check`.
- [x] **Step 3:** Restart the local knowledge service with the rebuilt binary
  and re-run the previously failing real queries, recording the observed
  response summary.
- [x] **Step 4:** Update K-08 and K-09 to implemented only after all available
  gates pass. Report files, commands, live evidence, and remaining gaps
  without committing or pushing.
