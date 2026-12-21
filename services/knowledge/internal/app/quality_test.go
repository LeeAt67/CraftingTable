package app

import (
	"math"
	"testing"

	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
	"github.com/leeat/craftingtable/services/knowledge/internal/retrieval"
	"github.com/leeat/craftingtable/services/knowledge/internal/store"
)

func qualityCandidate(
	externalID string,
	chunkID string,
	title string,
	content string,
	configure func(*fusedCandidate),
) fusedCandidate {
	candidate := fusedCandidate{
		candidate: store.Candidate{
			Item: domain.SearchItem{
				ChunkID:     chunkID,
				ConnectorID: "documents",
				ExternalID:  externalID,
				Title:       title,
				Content:     content,
			},
		},
		fromText: true,
	}
	if configure != nil {
		configure(&candidate)
	}
	return candidate
}

func withVector(similarity float64) func(*fusedCandidate) {
	return func(candidate *fusedCandidate) {
		candidate.fromVector = true
		candidate.candidate.VectorSimilarity = similarity
	}
}

func withTextHit(text bool) func(*fusedCandidate) {
	return func(candidate *fusedCandidate) {
		candidate.fromText = text
	}
}

func selectedChunkIDs(selected []assessedCandidate) []string {
	ids := make([]string, 0, len(selected))
	for _, candidate := range selected {
		ids = append(ids, candidate.fused.candidate.Item.ChunkID)
	}
	return ids
}

func equalStrings(left, right []string) bool {
	if len(left) != len(right) {
		return false
	}
	for index := range left {
		if left[index] != right[index] {
			return false
		}
	}
	return true
}

func assertClose(t *testing.T, label string, got, want float64) {
	t.Helper()
	if math.Abs(got-want) > 1e-9 {
		t.Fatalf("%s = %.12f, want %.12f", label, got, want)
	}
}

func TestQualityAssessmentUsesTitleDiscountAndSaturation(t *testing.T) {
	policy := DefaultQualityPolicy()
	terms := retrieval.NewQueryTerms(retrieval.NormalizeTokens("供应链管理"))

	titleOnly := policy.assessCandidate(terms, qualityCandidate(
		"a", "chunk-a", "供应链管理制度", "附录：联系人列表", nil,
	))
	assertClose(t, "title-only relevance", titleOnly.relevance, 0.5)

	bodyHit := policy.assessCandidate(terms, qualityCandidate(
		"b", "chunk-b", "制度汇编", "供应链管理的库存周转要求", nil,
	))
	assertClose(t, "body relevance", bodyHit.relevance, 1.0)

	longTerms := retrieval.NewQueryTerms(retrieval.NormalizeTokens(
		"请帮我整理一下供应链管理库存周转预测算法优化的历史方案和目前进展情况",
	))
	saturated := policy.assessCandidate(longTerms, qualityCandidate(
		"c", "chunk-c", "", "供应链管理 库存周转 预测算法", nil,
	))
	assertClose(t, "saturated relevance", saturated.relevance, 1.0)

	stopTerms := retrieval.NewQueryTerms(retrieval.NormalizeTokens("的了"))
	stopOnly := policy.assessCandidate(stopTerms, qualityCandidate(
		"d", "chunk-d", "", "任意正文", nil,
	))
	assertClose(t, "stop-word relevance", stopOnly.relevance, 1.0)
}

func TestQualityAnchorMissCapsUnlessVectorIsStrong(t *testing.T) {
	policy := DefaultQualityPolicy()
	terms := retrieval.NewQueryTerms(retrieval.NormalizeTokens("手软 Muse 主动智能 架构"))

	anchorPresent := policy.assessCandidate(terms, qualityCandidate(
		"muse", "chunk-muse", "Muse 会议议程", "Muse 主动智能架构评审", nil,
	))
	assertClose(t, "anchor-present relevance", anchorPresent.relevance, 0.875)

	generic := policy.assessCandidate(terms, qualityCandidate(
		"generic", "chunk-generic", "低代码平台", "低代码平台的主动智能架构设计", nil,
	))
	assertClose(t, "anchor-miss relevance", generic.relevance, policy.AnchorMissCap)

	weakVector := policy.assessCandidate(terms, qualityCandidate(
		"weak", "chunk-weak", "汽车服务规划", "智能座舱架构规划", withVector(0.45),
	))
	assertClose(t, "weak-vector capped relevance", weakVector.relevance, policy.AnchorMissCap)

	strongVector := policy.assessCandidate(terms, qualityCandidate(
		"strong", "chunk-strong", "项目资料", "项目规划正文", withVector(0.70),
	))
	assertClose(t, "strong-vector relevance", strongVector.relevance, 1.0)
}

func TestQualityDropsVectorNoiseAndLowRelevanceButKeepsTextHits(t *testing.T) {
	policy := DefaultQualityPolicy()
	terms := retrieval.NewQueryTerms(retrieval.NormalizeTokens("供应链管理"))
	base := []fusedCandidate{
		qualityCandidate("noise", "chunk-noise", "", "供应链管理", func(candidate *fusedCandidate) {
			candidate.fromText = false
			withVector(0.30)(candidate)
		}),
		qualityCandidate("text", "chunk-text", "", "供应链管理", withVector(0.30)),
		qualityCandidate("floor", "chunk-floor", "", "无关内容", func(candidate *fusedCandidate) {
			candidate.fromText = false
			withVector(0.45)(candidate)
		}),
		qualityCandidate("semantic", "chunk-semantic", "", "无关内容", func(candidate *fusedCandidate) {
			candidate.fromText = false
			withVector(0.50)(candidate)
		}),
	}

	selected, lowConfidence := policy.selectCandidates(terms, base, 10)
	if want := []string{"chunk-text", "chunk-semantic"}; !equalStrings(selectedChunkIDs(selected), want) {
		t.Fatalf("selected = %#v, want %#v", selectedChunkIDs(selected), want)
	}
	if lowConfidence {
		t.Fatal("lowConfidence = true for strong head")
	}
}

func TestQualityStableTierRerankAndPerSourceLimit(t *testing.T) {
	policy := DefaultQualityPolicy()
	terms := retrieval.NewQueryTerms(retrieval.NormalizeTokens("供应链管理"))
	base := []fusedCandidate{
		qualityCandidate("A", "a-title", "供应链管理制度", "附录", nil),
		qualityCandidate("B", "b-body", "制度汇编", "供应链管理", nil),
		qualityCandidate("A", "a-body-1", "制度汇编", "供应链管理 库存", nil),
		qualityCandidate("A", "a-body-2", "制度汇编", "供应链管理 周转", nil),
	}

	selected, _ := policy.selectCandidates(terms, base, 10)
	want := []string{"b-body", "a-body-1", "a-body-2"}
	if !equalStrings(selectedChunkIDs(selected), want) {
		t.Fatalf("selected = %#v, want %#v", selectedChunkIDs(selected), want)
	}
}

func TestQualityDeduplicatesExactContentAfterWhitespaceRemoval(t *testing.T) {
	policy := DefaultQualityPolicy()
	terms := retrieval.NewQueryTerms(retrieval.NormalizeTokens("会议"))
	base := []fusedCandidate{
		qualityCandidate("A", "chunk-a", "", "会议 周一 例会\n纪要", nil),
		qualityCandidate("B", "chunk-b", "", "会议周一例会 纪要", nil),
		qualityCandidate("C", "chunk-c", "", "会议 周二例会 纪要", nil),
	}

	selected, _ := policy.selectCandidates(terms, base, 10)
	want := []string{"chunk-a", "chunk-c"}
	if !equalStrings(selectedChunkIDs(selected), want) {
		t.Fatalf("deduped = %#v, want %#v", selectedChunkIDs(selected), want)
	}
}

func TestQualityLowConfidenceUsesHeadAnchorsAndThreshold(t *testing.T) {
	policy := DefaultQualityPolicy()
	anchorTerms := retrieval.NewQueryTerms(retrieval.NormalizeTokens("Muse 架构"))

	if !policy.isLowConfidence(anchorTerms, nil) {
		t.Fatal("empty results must be low confidence")
	}

	withoutAnchor := []assessedCandidate{{
		fused:     qualityCandidate("generic", "chunk-generic", "", "智能架构", nil),
		relevance: 0.9,
	}}
	if !policy.isLowConfidence(anchorTerms, withoutAnchor) {
		t.Fatal("anchor-missing head must be low confidence")
	}

	withAnchor := []assessedCandidate{{
		fused:     qualityCandidate("muse", "chunk-muse", "Muse 议程", "架构", nil),
		relevance: 0.9,
	}}
	if policy.isLowConfidence(anchorTerms, withAnchor) {
		t.Fatal("anchor-present strong head marked low confidence")
	}

	noAnchorTerms := retrieval.NewQueryTerms(retrieval.NormalizeTokens("供应链管理"))
	lowHead := []assessedCandidate{
		{relevance: 0.44},
		{relevance: 0.41},
		{relevance: 0.40},
		{relevance: 0.95},
	}
	if !policy.isLowConfidence(noAnchorTerms, lowHead) {
		t.Fatal("first three low-relevance items must be low confidence")
	}

	lowHead[0].relevance = 0.46
	if policy.isLowConfidence(noAnchorTerms, lowHead) {
		t.Fatal("head containing threshold-passing relevance marked low confidence")
	}
}

func TestQualitySeparatesEligibleCandidatesFromLimitTruncation(t *testing.T) {
	policy := DefaultQualityPolicy()
	terms := retrieval.NewQueryTerms(retrieval.NormalizeTokens("供应链管理"))
	base := []fusedCandidate{
		qualityCandidate("A", "a-body-1", "制度汇编", "供应链管理 库存", nil),
		qualityCandidate("B", "b-body", "制度汇编", "供应链管理 周转", nil),
		qualityCandidate("A", "a-body-2", "制度汇编", "供应链管理 计划", nil),
		qualityCandidate("C", "c-noise", "无关", "无关内容", func(candidate *fusedCandidate) {
			candidate.fromText = false
			withVector(0.30)(candidate)
		}),
	}
	eligible := policy.eligibleCandidates(terms, base)
	if want := []string{"a-body-1", "b-body", "a-body-2"}; !equalStrings(selectedChunkIDs(eligible), want) {
		t.Fatalf("eligible = %#v, want %#v", selectedChunkIDs(eligible), want)
	}
	selected, lowConfidence := policy.selectWithinLimit(terms, eligible, 2)
	if want := []string{"a-body-1", "b-body"}; !equalStrings(selectedChunkIDs(selected), want) {
		t.Fatalf("selected = %#v, want %#v", selectedChunkIDs(selected), want)
	}
	if lowConfidence {
		t.Fatal("strong head marked low confidence")
	}
}
