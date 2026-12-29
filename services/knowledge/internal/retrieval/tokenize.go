package retrieval

import (
	"math"
	"strings"
	"unicode"

	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
)

const (
	anchorTokenWeight  = 3.0
	contentTokenWeight = 1.0
	stopwordHan        = "的是在了和与等也就都还把被让给对从向往往以于为将已曾正须需该此那这其所之而或并且则虽即若因故由虽然但却又再更最很非常十分百千万亿个只些么呢吧啊呀嘛"
)

var genericASCII = map[string]struct{}{
	"a": {}, "an": {}, "the": {}, "and": {}, "or": {}, "of": {}, "to": {},
	"in": {}, "on": {}, "for": {}, "is": {}, "are": {}, "be": {}, "by": {},
	"at": {}, "as": {}, "it": {}, "this": {}, "that": {}, "with": {},
	"from": {}, "how": {}, "what": {}, "why": {}, "when": {}, "who": {},
	"ai": {}, "api": {}, "app": {}, "id": {}, "ui": {}, "ux": {}, "pc": {},
	"web": {}, "sdk": {}, "doc": {}, "docs": {}, "pr": {}, "mr": {}, "bug": {},
	"ok": {}, "qa": {}, "faq": {}, "hr": {}, "pm": {}, "rd": {}, "url": {},
	"http": {}, "https": {}, "www": {}, "com": {},
}

// queryFillers are interrogative and request-framing phrases removed before
// query tokenization. Phrases are grouped longest-first so a shorter filler
// cannot split a longer one.
var queryFillers = []string{
	"请介绍一下", "请告诉我",
	"麻烦帮我", "可不可以", "我想知道", "我想了解",
	"介绍一下", "说明一下", "解释一下", "总结一下", "整理一下",
	"为什么", "怎么样", "怎么办", "能不能", "有没有",
	"麻烦你", "想知道", "想了解", "告诉我", "介绍下",
	"请介绍", "请说明", "请解释", "请总结", "请整理", "请帮我",
	"查一下", "找一下", "看一下", "搜一下",
	"请问", "帮我", "为何", "怎么", "怎样", "如何", "什么",
	"哪些", "哪个", "哪里", "哪儿", "是否", "能否", "可否", "多少", "一下",
}

// NormalizeText applies the same deterministic normalization used for query tokens.
func NormalizeText(input string) string {
	return cases.Fold().String(norm.NFKC.String(input))
}

// NormalizeTokens applies the same deterministic normalization for indexing and queries.
func NormalizeTokens(input string) []string {
	normalized := NormalizeText(input)
	tokens := make([]string, 0)
	seen := make(map[string]struct{})
	var word []rune
	var han []rune

	appendToken := func(value string) {
		if value == "" {
			return
		}
		if _, exists := seen[value]; exists {
			return
		}
		seen[value] = struct{}{}
		tokens = append(tokens, value)
	}
	flushWord := func() {
		if len(word) == 0 {
			return
		}
		appendToken(strings.ToLower(string(word)))
		word = word[:0]
	}
	flushHan := func() {
		if len(han) == 0 {
			return
		}
		if len(han) == 1 {
			appendToken(string(han))
		} else {
			for index := 0; index+1 < len(han); index++ {
				appendToken(string(han[index : index+2]))
			}
		}
		han = han[:0]
	}

	for _, current := range normalized {
		if unicode.Is(unicode.Han, current) {
			flushWord()
			han = append(han, current)
			continue
		}
		flushHan()
		if unicode.IsLetter(current) || unicode.IsDigit(current) {
			word = append(word, current)
			continue
		}
		flushWord()
	}
	flushHan()
	flushWord()
	return tokens
}

// NormalizeQueryTokens removes common interrogative and request-framing
// phrases before tokenization. It is used only for query analysis; indexing
// keeps NormalizeTokens so stored full-text and embedding semantics do not
// change.
func NormalizeQueryTokens(input string) []string {
	normalized := NormalizeText(input)
	for _, filler := range queryFillers {
		normalized = strings.ReplaceAll(normalized, filler, " ")
	}
	return NormalizeTokens(normalized)
}

// QueryTerms is the deterministic discrimination profile derived from normalized tokens.
type QueryTerms struct {
	tokens  []string
	anchors []string
}

func NewQueryTerms(tokens []string) QueryTerms {
	unique := make([]string, 0, len(tokens))
	seen := make(map[string]struct{}, len(tokens))
	anchors := make([]string, 0)
	for _, raw := range tokens {
		token := strings.ToLower(strings.TrimSpace(raw))
		if token == "" {
			continue
		}
		if _, exists := seen[token]; exists {
			continue
		}
		seen[token] = struct{}{}
		unique = append(unique, token)
		if IsAnchorToken(token) {
			anchors = append(anchors, token)
		}
	}
	return QueryTerms{tokens: unique, anchors: anchors}
}

func (q QueryTerms) Tokens() []string {
	return append([]string(nil), q.tokens...)
}

func (q QueryTerms) Anchors() []string {
	return append([]string(nil), q.anchors...)
}

func (q QueryTerms) HasAnchors() bool {
	return len(q.anchors) > 0
}

func (q QueryTerms) WeightedTokens() []string {
	result := make([]string, 0, len(q.tokens))
	for _, token := range q.tokens {
		if TokenWeight(token) > 0 {
			result = append(result, token)
		}
	}
	return result
}

func (q QueryTerms) TotalWeight() float64 {
	total := 0.0
	for _, token := range q.tokens {
		total += TokenWeight(token)
	}
	return total
}

// IsAnchorToken identifies high-discrimination ASCII names and identifiers.
func IsAnchorToken(token string) bool {
	token = strings.ToLower(strings.TrimSpace(token))
	if len(token) < 2 {
		return false
	}
	hasLetter := false
	for _, current := range token {
		isDigit := current >= '0' && current <= '9'
		isLetter := current >= 'a' && current <= 'z'
		if !isDigit && !isLetter {
			return false
		}
		hasLetter = hasLetter || isLetter
	}
	if !hasLetter {
		return len(token) >= 5
	}
	_, generic := genericASCII[token]
	return !generic
}

// TokenWeight maps a normalized token to its lexical discrimination weight.
func TokenWeight(token string) float64 {
	token = strings.ToLower(strings.TrimSpace(token))
	if token == "" {
		return 0
	}
	if IsAnchorToken(token) {
		return anchorTokenWeight
	}
	if len([]rune(token)) < 2 {
		return 0
	}
	if isStopBigram(token) {
		return 0
	}
	return contentTokenWeight
}

func isStopBigram(token string) bool {
	runes := []rune(token)
	if len(runes) < 2 {
		return false
	}
	if !unicode.Is(unicode.Han, runes[0]) || !unicode.Is(unicode.Han, runes[1]) {
		return false
	}
	return strings.ContainsRune(stopwordHan, runes[0]) ||
		strings.ContainsRune(stopwordHan, runes[1])
}

// BuildTSQuery joins normalized lexemes with OR so an exact term cannot be lost to query syntax.
func BuildTSQuery(tokens []string) string {
	return buildTSQuery(tokens, " | ")
}

// BuildAndTSQuery joins normalized lexemes with AND.
func BuildAndTSQuery(tokens []string) string {
	return buildTSQuery(tokens, " & ")
}

func buildTSQuery(tokens []string, operator string) string {
	if len(tokens) == 0 {
		return ""
	}
	parts := make([]string, 0, len(tokens))
	for _, token := range tokens {
		parts = append(parts, quoteLexeme(token))
	}
	return strings.Join(parts, operator)
}

// BuildAdjacentAndOrTSQuery joins up to pairs evenly selected adjacent pairs
// with AND, then joins the pairs with OR.
func BuildAdjacentAndOrTSQuery(tokens []string, pairs int) string {
	if len(tokens) == 0 || pairs <= 0 {
		return ""
	}
	if len(tokens) == 1 {
		return quoteLexeme(tokens[0])
	}
	maxPairs := len(tokens) - 1
	count := min(pairs, maxPairs)
	parts := make([]string, 0, count)
	for index := 0; index < count; index++ {
		start := 0
		if count > 1 {
			start = int(math.Round(
				float64(index) * float64(maxPairs-1) / float64(count-1),
			))
		}
		parts = append(parts,
			quoteLexeme(tokens[start])+" & "+quoteLexeme(tokens[start+1]),
		)
	}
	return strings.Join(parts, " | ")
}

// SelectSparseTokens chooses up to n content tokens spread across the input.
func SelectSparseTokens(tokens []string, n int) []string {
	if n <= 0 {
		return []string{}
	}
	content := make([]string, 0, len(tokens))
	for _, token := range tokens {
		if len([]rune(token)) < 2 || TokenWeight(token) <= 0 {
			continue
		}
		content = append(content, token)
	}
	return selectEvenly(content, n)
}

// SelectAndTokens prioritizes anchors and fills remaining AND slots with
// evenly selected content tokens.
func SelectAndTokens(tokens []string, n int) []string {
	if n <= 0 {
		return []string{}
	}
	selected := make([]string, 0, n)
	seen := make(map[string]struct{}, n)
	for _, token := range tokens {
		if len(selected) >= n {
			break
		}
		if !IsAnchorToken(token) {
			continue
		}
		if _, exists := seen[token]; exists {
			continue
		}
		seen[token] = struct{}{}
		selected = append(selected, token)
	}
	if len(selected) < n {
		rest := make([]string, 0, len(tokens))
		for _, token := range tokens {
			if _, exists := seen[token]; exists {
				continue
			}
			rest = append(rest, token)
		}
		for _, token := range SelectSparseTokens(rest, n-len(selected)) {
			if _, exists := seen[token]; exists {
				continue
			}
			seen[token] = struct{}{}
			selected = append(selected, token)
		}
	}
	return selected
}

func selectEvenly(tokens []string, n int) []string {
	if n <= 0 || len(tokens) == 0 {
		return []string{}
	}
	if len(tokens) <= n {
		return append([]string(nil), tokens...)
	}
	selected := make([]string, 0, n)
	for index := 0; index < n; index++ {
		position := 0
		if n > 1 {
			position = int(math.Round(
				float64(index) * float64(len(tokens)-1) / float64(n-1),
			))
		}
		selected = append(selected, tokens[position])
	}
	return selected
}

func quoteLexeme(token string) string {
	return "'" + strings.ReplaceAll(token, "'", "''") + "'"
}

// TokenText returns normalized tokens separated by spaces for PostgreSQL to_tsvector.
func TokenText(input string) string {
	return strings.Join(NormalizeTokens(input), " ")
}
