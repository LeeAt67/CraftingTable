package app

import (
	"math"
	"sort"
	"strings"

	"github.com/leeat/craftingtable/services/knowledge/internal/retrieval"
)

const (
	defaultRelevanceFloor          = 0.40
	defaultAnchorMissCap           = 0.20
	defaultLexicalSaturationWeight = 8.0
	defaultMaxChunksPerSource      = 2
	defaultRerankTierHigh          = 0.80
	defaultRerankTierMid           = 0.50
	defaultShortQueryMaxWeight     = 2.0
	defaultLowConfidenceThreshold  = 0.45
	defaultMinVectorSimilarity     = 0.35
	defaultFullVectorSimilarity    = 0.65
	defaultStrongVectorSimilarity  = 0.60
	titleOnlyFactor                = 0.5
	lowConfidenceHeadSize          = 3
)

type QualityPolicy struct {
	RelevanceFloor          float64
	AnchorMissCap           float64
	LexicalSaturationWeight float64
	MaxChunksPerSource      int
	DedupeExactContent      bool
	RerankEnabled           bool
	RerankTierHigh          float64
	RerankTierMid           float64
	ShortQueryMaxWeight     float64
	LowConfidenceThreshold  float64
	MinVectorSimilarity     float64
	FullVectorSimilarity    float64
	StrongVectorSimilarity  float64
}

func DefaultQualityPolicy() QualityPolicy {
	return QualityPolicy{
		RelevanceFloor:          defaultRelevanceFloor,
		AnchorMissCap:           defaultAnchorMissCap,
		LexicalSaturationWeight: defaultLexicalSaturationWeight,
		MaxChunksPerSource:      defaultMaxChunksPerSource,
		DedupeExactContent:      true,
		RerankEnabled:           true,
		RerankTierHigh:          defaultRerankTierHigh,
		RerankTierMid:           defaultRerankTierMid,
		ShortQueryMaxWeight:     defaultShortQueryMaxWeight,
		LowConfidenceThreshold:  defaultLowConfidenceThreshold,
		MinVectorSimilarity:     defaultMinVectorSimilarity,
		FullVectorSimilarity:    defaultFullVectorSimilarity,
		StrongVectorSimilarity:  defaultStrongVectorSimilarity,
	}
}

type assessedCandidate struct {
	fused     fusedCandidate
	relevance float64
	rankScore float64
}

func (p QualityPolicy) assessCandidate(
	terms retrieval.QueryTerms,
	candidate fusedCandidate,
) assessedCandidate {
	title := retrieval.NormalizeText(candidate.candidate.Item.Title)
	body := candidateBody(candidate)
	vectorSimilarity := candidateVectorSimilarity(candidate)

	lexical := p.lexicalScore(terms, title, body)
	semantic := p.semanticScore(vectorSimilarity)
	relevance := math.Max(lexical, semantic)
	rankScore := relevance
	if terms.TotalWeight() > 0 &&
		terms.TotalWeight() <= p.ShortQueryMaxWeight &&
		vectorSimilarity != nil {
		rankScore = (lexical + semantic) / 2
	}

	if terms.HasAnchors() &&
		!containsAnyAnchor(terms, title+"\n"+body) &&
		(vectorSimilarity == nil || *vectorSimilarity < p.StrongVectorSimilarity) {
		relevance = math.Min(relevance, p.AnchorMissCap)
		rankScore = math.Min(rankScore, p.AnchorMissCap)
	}
	return assessedCandidate{
		fused:     candidate,
		relevance: relevance,
		rankScore: rankScore,
	}
}

func (p QualityPolicy) selectCandidates(
	terms retrieval.QueryTerms,
	base []fusedCandidate,
	limit int,
) ([]assessedCandidate, bool) {
	eligible := p.eligibleCandidates(terms, base)
	return p.selectWithinLimit(terms, eligible, limit)
}

func (p QualityPolicy) eligibleCandidates(
	terms retrieval.QueryTerms,
	base []fusedCandidate,
) []assessedCandidate {
	assessed := make([]assessedCandidate, 0, len(base))
	for _, candidate := range base {
		if p.isVectorNoise(candidate) {
			continue
		}
		item := p.assessCandidate(terms, candidate)
		if item.relevance < p.RelevanceFloor {
			continue
		}
		assessed = append(assessed, item)
	}
	if p.RerankEnabled {
		sort.SliceStable(assessed, func(left, right int) bool {
			return p.rankTier(assessed[left].rankScore) <
				p.rankTier(assessed[right].rankScore)
		})
	}

	selected := make([]assessedCandidate, 0, len(assessed))
	seenContent := make(map[string]struct{})
	perSource := make(map[string]int)
	for _, candidate := range assessed {
		contentKey := ""
		if p.DedupeExactContent {
			contentKey = contentFingerprint(candidate.fused.candidate.Item.Content)
			if contentKey != "" {
				if _, exists := seenContent[contentKey]; exists {
					continue
				}
			}
		}
		sourceKey := ""
		if p.MaxChunksPerSource > 0 {
			item := candidate.fused.candidate.Item
			sourceKey = item.ConnectorID + "\x00" + item.ExternalID
			if perSource[sourceKey] >= p.MaxChunksPerSource {
				continue
			}
		}
		if contentKey != "" {
			seenContent[contentKey] = struct{}{}
		}
		if sourceKey != "" {
			perSource[sourceKey]++
		}
		selected = append(selected, candidate)
	}
	return selected
}

func (p QualityPolicy) selectWithinLimit(
	terms retrieval.QueryTerms,
	eligible []assessedCandidate,
	limit int,
) ([]assessedCandidate, bool) {
	if limit < 0 {
		limit = 0
	}
	count := min(limit, len(eligible))
	selected := append([]assessedCandidate(nil), eligible[:count]...)
	return selected, p.isLowConfidence(terms, selected)
}

func (p QualityPolicy) lexicalScore(
	terms retrieval.QueryTerms,
	normalizedTitle string,
	normalizedBody string,
) float64 {
	total := terms.TotalWeight()
	if total <= 0 {
		return 1
	}
	matched := 0.0
	for _, token := range terms.Tokens() {
		weight := retrieval.TokenWeight(token)
		if weight <= 0 {
			continue
		}
		switch {
		case strings.Contains(normalizedBody, token):
			matched += weight
		case strings.Contains(normalizedTitle, token):
			matched += weight * titleOnlyFactor
		}
	}
	denominator := math.Min(total, p.LexicalSaturationWeight)
	if denominator <= 0 {
		return 1
	}
	return math.Max(0, math.Min(1, matched/denominator))
}

func (p QualityPolicy) semanticScore(similarity *float64) float64 {
	if similarity == nil {
		return 0
	}
	span := p.FullVectorSimilarity - p.MinVectorSimilarity
	if span <= 0 {
		if *similarity >= p.FullVectorSimilarity {
			return 1
		}
		return 0
	}
	return math.Max(0, math.Min(1, (*similarity-p.MinVectorSimilarity)/span))
}

func (p QualityPolicy) isVectorNoise(candidate fusedCandidate) bool {
	if candidate.fromText || !candidate.fromVector {
		return false
	}
	return candidate.candidate.VectorSimilarity < p.MinVectorSimilarity
}

func (p QualityPolicy) rankTier(rankScore float64) int {
	switch {
	case rankScore >= p.RerankTierHigh:
		return 0
	case rankScore >= p.RerankTierMid:
		return 1
	default:
		return 2
	}
}

func (p QualityPolicy) isLowConfidence(
	terms retrieval.QueryTerms,
	selected []assessedCandidate,
) bool {
	if len(selected) == 0 {
		return true
	}
	headSize := min(lowConfidenceHeadSize, len(selected))
	if terms.HasAnchors() {
		anchorPresent := false
		for _, candidate := range selected[:headSize] {
			title := retrieval.NormalizeText(candidate.fused.candidate.Item.Title)
			body := candidateBody(candidate.fused)
			if containsAnyAnchor(terms, title+"\n"+body) {
				anchorPresent = true
				break
			}
		}
		if !anchorPresent {
			return true
		}
	}
	best := 0.0
	for _, candidate := range selected[:headSize] {
		if candidate.relevance > best {
			best = candidate.relevance
		}
	}
	return best < p.LowConfidenceThreshold
}

func candidateBody(candidate fusedCandidate) string {
	item := candidate.candidate.Item
	parts := make([]string, 0, len(item.HeadingPath)+len(item.Path)+1)
	if len(item.HeadingPath) > 0 {
		parts = append(parts, strings.Join(item.HeadingPath, " "))
	}
	for _, segment := range item.Path {
		if segment.Title != "" {
			parts = append(parts, segment.Title)
		}
	}
	parts = append(parts, item.Content)
	return retrieval.NormalizeText(strings.Join(parts, "\n"))
}

func candidateVectorSimilarity(candidate fusedCandidate) *float64 {
	if !candidate.fromVector {
		return nil
	}
	similarity := candidate.candidate.VectorSimilarity
	return &similarity
}

func containsAnyAnchor(terms retrieval.QueryTerms, normalizedText string) bool {
	for _, anchor := range terms.Anchors() {
		if strings.Contains(normalizedText, anchor) {
			return true
		}
	}
	return false
}

func contentFingerprint(content string) string {
	normalized := retrieval.NormalizeText(content)
	return strings.Join(strings.Fields(normalized), "")
}
