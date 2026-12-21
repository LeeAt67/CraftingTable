package retrieval

import (
	"reflect"
	"testing"
)

func TestNormalizeTextUsesNFKCAndCaseFolding(t *testing.T) {
	got := NormalizeText("ＡＢＣ　Muse")
	want := "abc muse"
	if got != want {
		t.Fatalf("NormalizeText() = %q, want %q", got, want)
	}
}

func TestNormalizeTokensChineseBigrams(t *testing.T) {
	got := NormalizeTokens("ＡＢＣ　数据库 部署！")
	want := []string{"abc", "数据", "据库", "部署"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("NormalizeTokens() = %#v, want %#v", got, want)
	}
}

func TestNormalizeTokensSingleHanAndMixedTerms(t *testing.T) {
	tests := []struct {
		name  string
		input string
		want  []string
	}{
		{name: "single Han", input: "库", want: []string{"库"}},
		{
			name:  "mixed and deduplicated",
			input: "接口 API v2 接口",
			want:  []string{"接口", "api", "v2"},
		},
		{
			name:  "punctuation only",
			input: "  !!! ，。 ()  ",
			want:  []string{},
		},
		{
			name:  "sql operators are inert text",
			input: "foo' | !bar & (baz)",
			want:  []string{"foo", "bar", "baz"},
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			got := NormalizeTokens(test.input)
			if !reflect.DeepEqual(got, test.want) {
				t.Fatalf("NormalizeTokens() = %#v, want %#v", got, test.want)
			}
		})
	}
}

func TestNormalizeQueryTokensReplacesQuestionAndRequestFillers(t *testing.T) {
	tests := []struct {
		input string
		want  []string
	}{
		{
			input: "请介绍一下部署失败的原因",
			want:  []string{"部署", "署失", "失败", "败的", "的原", "原因"},
		},
		{
			input: "为什么部署会失败",
			want:  []string{"部署", "署会", "会失", "失败"},
		},
		{
			input: "怎么排查部署失败",
			want:  []string{"排查", "查部", "部署", "署失", "失败"},
		},
		{
			input: "请问 Knowledge Base 如何搜索？",
			want:  []string{"knowledge", "base", "搜索"},
		},
		{
			input: "产品介绍",
			want:  []string{"产品", "品介", "介绍"},
		},
		{
			input: "请问一下",
			want:  []string{},
		},
	}
	for _, test := range tests {
		if got := NormalizeQueryTokens(test.input); !reflect.DeepEqual(got, test.want) {
			t.Fatalf("NormalizeQueryTokens(%q) = %#v, want %#v", test.input, got, test.want)
		}
	}
}

func TestBuildTSQueryProducesOnlyControlledLexemes(t *testing.T) {
	got := BuildTSQuery([]string{"foo", "bar", "数据"})
	want := "'foo' | 'bar' | '数据'"
	if got != want {
		t.Fatalf("BuildTSQuery() = %q, want %q", got, want)
	}
	if got := BuildTSQuery(nil); got != "" {
		t.Fatalf("empty BuildTSQuery() = %q, want empty", got)
	}
}

func TestBuildAndTSQueryEscapesControlledLexemes(t *testing.T) {
	got := BuildAndTSQuery([]string{"foo", "o'neil"})
	want := "'foo' & 'o''neil'"
	if got != want {
		t.Fatalf("BuildAndTSQuery() = %q, want %q", got, want)
	}
	if got := BuildAndTSQuery(nil); got != "" {
		t.Fatalf("empty BuildAndTSQuery() = %q, want empty", got)
	}
}

func TestBuildAdjacentAndOrTSQueryUsesEvenlySelectedPairs(t *testing.T) {
	got := BuildAdjacentAndOrTSQuery([]string{"a", "b", "c", "d", "e"}, 3)
	want := "'a' & 'b' | 'c' & 'd' | 'd' & 'e'"
	if got != want {
		t.Fatalf("BuildAdjacentAndOrTSQuery() = %q, want %q", got, want)
	}
	if got := BuildAdjacentAndOrTSQuery([]string{"o'neil"}, 3); got != "'o''neil'" {
		t.Fatalf("single-token fallback = %q", got)
	}
	if got := BuildAdjacentAndOrTSQuery(nil, 3); got != "" {
		t.Fatalf("empty fallback = %q", got)
	}
}

func TestTokenSelectionPrefersAnchorsAndSpreadsContent(t *testing.T) {
	if got, want := SelectSparseTokens([]string{"aa", "bb", "cc", "dd", "ee"}, 3), []string{"aa", "cc", "ee"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("SelectSparseTokens() = %#v, want %#v", got, want)
	}
	if got, want := SelectAndTokens([]string{"the", "and", "alpha", "beta"}, 2), []string{"alpha", "beta"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("anchors-first selection = %#v, want %#v", got, want)
	}
	if got, want := SelectAndTokens([]string{"the", "and", "for", "alpha"}, 2), []string{"alpha", "the"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("mixed selection = %#v, want %#v", got, want)
	}
}

func TestTokenWeightAndQueryTermsIdentifyAnchorsAndStopBigrams(t *testing.T) {
	weights := map[string]float64{
		"muse":  3,
		"ai":    1,
		"供应":    1,
		"的了":    0,
		"的":     0,
		"1234":  1,
		"12345": 3,
		"v2":    3,
	}
	for token, want := range weights {
		if got := TokenWeight(token); got != want {
			t.Fatalf("TokenWeight(%q) = %v, want %v", token, got, want)
		}
	}

	terms := NewQueryTerms(NormalizeTokens("Muse AI 供应链管理 的了 1234 12345 v2"))
	if want := []string{"muse", "12345", "v2"}; !reflect.DeepEqual(terms.Anchors(), want) {
		t.Fatalf("anchors = %#v, want %#v", terms.Anchors(), want)
	}
	if !terms.HasAnchors() {
		t.Fatal("HasAnchors() = false")
	}
	if got, want := terms.TotalWeight(), 15.0; got != want {
		t.Fatalf("TotalWeight() = %v, want %v", got, want)
	}
	for _, token := range terms.WeightedTokens() {
		if token == "的了" || token == "的" {
			t.Fatalf("non-discriminating token leaked into weighted tokens: %#v", terms.WeightedTokens())
		}
	}
}
