package store

import (
	"context"
	"errors"
	"math"
	"testing"

	"github.com/jackc/pgx/v5"
)

func TestFormatVectorIsStableAndRejectsNonFiniteValues(t *testing.T) {
	got, err := FormatVector([]float32{0.1, 0.2, -0.3})
	if err != nil {
		t.Fatalf("FormatVector: %v", err)
	}
	if got != "[0.1,0.2,-0.3]" {
		t.Fatalf("FormatVector() = %q", got)
	}
	if _, err := FormatVector([]float32{float32(math.NaN())}); err == nil {
		t.Fatal("NaN vector accepted")
	}
}

func TestSourceIdentityAndVersionsAreDeterministic(t *testing.T) {
	first := SourceID("documents", "doc-1")
	if first == "" || first != SourceID("documents", "doc-1") {
		t.Fatalf("source ID = %q", first)
	}
	if first == SourceID("documents", "doc-2") {
		t.Fatal("external ID did not change source ID")
	}

	base := MetadataVersion("标题", nil, "text/markdown", "rev-1")
	if base != MetadataVersion("标题", nil, "text/markdown", "rev-1") {
		t.Fatal("metadata version is not stable")
	}
	if base == MetadataVersion("新标题", nil, "text/markdown", "rev-1") {
		t.Fatal("title did not change metadata version")
	}
	if base == MetadataVersion("标题", nil, "text/markdown", "rev-2") {
		t.Fatal("revision did not change metadata version")
	}
}

type fakeRow struct {
	exists bool
}

func (f fakeRow) Scan(dest ...any) error {
	value, ok := dest[0].(*bool)
	if !ok {
		return errors.New("unexpected destination")
	}
	*value = f.exists
	return nil
}

type fakeQueryRower struct {
	exists bool
}

func (f fakeQueryRower) QueryRow(context.Context, string, ...any) pgx.Row {
	return fakeRow{exists: f.exists}
}

func TestEnsurePgvectorFailsWhenExtensionMissing(t *testing.T) {
	err := ensurePgvector(context.Background(), fakeQueryRower{exists: false})
	if !errors.Is(err, ErrPgvectorUnavailable) {
		t.Fatalf("missing extension error = %v", err)
	}
	if err := ensurePgvector(context.Background(), fakeQueryRower{exists: true}); err != nil {
		t.Fatalf("present extension error = %v", err)
	}
}
