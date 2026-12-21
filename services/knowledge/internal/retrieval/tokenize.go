package retrieval

import (
	"strings"
	"unicode"

	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
)

// NormalizeTokens applies the same deterministic normalization for indexing and queries.
func NormalizeTokens(input string) []string {
	normalized := cases.Fold().String(norm.NFKC.String(input))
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

// BuildTSQuery joins normalized lexemes with OR so an exact term cannot be lost to query syntax.
func BuildTSQuery(tokens []string) string {
	if len(tokens) == 0 {
		return ""
	}
	parts := make([]string, 0, len(tokens))
	for _, token := range tokens {
		escaped := strings.ReplaceAll(token, "'", "''")
		parts = append(parts, "'"+escaped+"'")
	}
	return strings.Join(parts, " | ")
}

// TokenText returns normalized tokens separated by spaces for PostgreSQL to_tsvector.
func TokenText(input string) string {
	return strings.Join(NormalizeTokens(input), " ")
}
