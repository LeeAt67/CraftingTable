package retrieval

import (
	"reflect"
	"testing"
)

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
