package extract

import (
	"errors"
	"testing"
)

func TestExtractorSupportsMarkdownAndPlainText(t *testing.T) {
	extractor := New()
	for _, mimeType := range []string{"text/markdown; charset=utf-8", "text/plain"} {
		got, err := extractor.Extract(mimeType, []byte("# 标题\n正文"))
		if err != nil {
			t.Fatalf("Extract(%q): %v", mimeType, err)
		}
		if got != "# 标题\n正文" {
			t.Fatalf("Extract(%q) = %q", mimeType, got)
		}
	}
}

func TestExtractorRejectsUnsupportedAndInvalidUTF8(t *testing.T) {
	extractor := New()
	if _, err := extractor.Extract("application/pdf", []byte("%PDF")); !errors.Is(err, ErrUnsupportedMIME) {
		t.Fatalf("pdf error = %v", err)
	}
	if _, err := extractor.Extract("text/plain", []byte{0xff, 0xfe}); !errors.Is(err, ErrInvalidUTF8) {
		t.Fatalf("invalid utf8 error = %v", err)
	}
}
