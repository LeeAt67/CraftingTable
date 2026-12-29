package retrieval

import (
	"reflect"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestChunkDocumentUsesGFMStructureAndByteOffsets(t *testing.T) {
	content := []byte("# 标题\n\n开头段落。\n\n## 故障排查\n\n部署失败时先检查端口。\n\n| 项 | 值 |\n| --- | --- |\n| 端口 | 3001 |\n")

	chunks := ChunkDocument("source-1", "rev-1", content)

	if len(chunks) != 2 {
		t.Fatalf("chunk count = %d, want 2: %#v", len(chunks), chunks)
	}
	if got, want := chunks[0].HeadingPath, []string{"标题"}; !equalStrings(got, want) {
		t.Fatalf("first heading path = %#v, want %#v", got, want)
	}
	if chunks[0].Content != "开头段落。" {
		t.Fatalf("first content = %q", chunks[0].Content)
	}
	if got, want := chunks[1].HeadingPath, []string{"标题", "故障排查"}; !equalStrings(got, want) {
		t.Fatalf("second heading path = %#v, want %#v", got, want)
	}
	if !strings.Contains(chunks[1].Content, "| 端口 | 3001 |") {
		t.Fatalf("second content missing table: %q", chunks[1].Content)
	}

	for index, chunk := range chunks {
		if chunk.Ordinal != index {
			t.Fatalf("ordinal = %d, want %d", chunk.Ordinal, index)
		}
		if chunk.StartOffset < 0 || chunk.EndOffset > len(content) || chunk.StartOffset >= chunk.EndOffset {
			t.Fatalf("invalid offsets: %+v", chunk)
		}
		if got := string(content[chunk.StartOffset:chunk.EndOffset]); got != chunk.Content {
			t.Fatalf("offset slice = %q, want %q", got, chunk.Content)
		}
		if chunk.ContentHash == "" {
			t.Fatal("content hash is empty")
		}
	}
}

func TestChunkDocumentKeepsFencedCodeAndHeadingTextLiteral(t *testing.T) {
	content := []byte("## 示例\n\n```go\n# not heading\nfmt.Println(\"x\")\n```\n")

	chunks := ChunkDocument("source-1", "rev-1", content)

	if len(chunks) != 1 {
		t.Fatalf("chunk count = %d, want 1: %#v", len(chunks), chunks)
	}
	if got, want := chunks[0].HeadingPath, []string{"示例"}; !equalStrings(got, want) {
		t.Fatalf("heading path = %#v, want %#v", got, want)
	}
	if !strings.HasPrefix(chunks[0].Content, "```go") ||
		!strings.Contains(chunks[0].Content, "# not heading") {
		t.Fatalf("fenced code chunk = %q", chunks[0].Content)
	}
}

func TestChunkDocumentIsDeterministicAndVersioned(t *testing.T) {
	content := []byte("# 标题\n\n同样的内容。\n")

	first := ChunkDocument("source-1", "rev-1", content)
	second := ChunkDocument("source-1", "rev-1", content)
	otherVersion := ChunkDocument("source-1", "rev-2", content)

	if len(first) != 1 || len(second) != 1 || len(otherVersion) != 1 {
		t.Fatalf("unexpected chunks: %#v %#v %#v", first, second, otherVersion)
	}
	if !reflect.DeepEqual(first[0], second[0]) {
		t.Fatalf("same input changed chunks: %#v %#v", first[0], second[0])
	}
	if first[0].ID == otherVersion[0].ID {
		t.Fatalf("version did not change chunk ID: %q", first[0].ID)
	}
}

func TestChunkDocumentSplitsOversizedCodeByLines(t *testing.T) {
	var builder strings.Builder
	builder.WriteString("# 长代码\n\n```text\n")
	for index := 0; index < 80; index++ {
		builder.WriteString("0123456789012345678901234567890123456789\n")
	}
	builder.WriteString("```\n")
	content := []byte(builder.String())

	chunks := ChunkDocument("source-1", "rev-1", content)

	if len(chunks) < 2 {
		t.Fatalf("chunk count = %d, want multiple chunks", len(chunks))
	}
	for _, chunk := range chunks {
		if runes := utf8.RuneCountInString(chunk.Content); runes > MaxChunkRunes {
			t.Fatalf("chunk has %d runes, limit %d: %q", runes, MaxChunkRunes, chunk.Content)
		}
		if got := string(content[chunk.StartOffset:chunk.EndOffset]); got != chunk.Content {
			t.Fatalf("offset mismatch")
		}
	}
}

func TestChunkDocumentAcceptsEmptyContent(t *testing.T) {
	if chunks := ChunkDocument("source-1", "rev-1", nil); len(chunks) != 0 {
		t.Fatalf("empty content chunks = %#v", chunks)
	}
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
