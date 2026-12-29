package retrieval

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/leeat/craftingtable/services/knowledge/internal/domain"
	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/extension"
	"github.com/yuin/goldmark/text"
)

const (
	TargetChunkRunes = 800
	MaxChunkRunes    = 1200
)

type headingEntry struct {
	level int
	title string
}

type byteRange struct {
	start int
	end   int
}

// ChunkDocument turns CommonMark/GFM into deterministic heading-aware chunks.
func ChunkDocument(sourceID, version string, content []byte) []domain.Chunk {
	if len(content) == 0 {
		return []domain.Chunk{}
	}
	parser := goldmark.New(goldmark.WithExtensions(extension.GFM)).Parser()
	document := parser.Parse(text.NewReader(content))
	headings := make([]headingEntry, 0)
	chunks := make([]domain.Chunk, 0)
	pending := byteRange{start: -1, end: -1}

	flush := func() {
		if pending.start < 0 || pending.end <= pending.start {
			return
		}
		start, end := trimRange(content, pending.start, pending.end)
		if end > start {
			body := string(content[start:end])
			ordinal := len(chunks)
			hash := sha256.Sum256([]byte(body))
			chunks = append(chunks, domain.Chunk{
				ID:          chunkID(sourceID, version, ordinal),
				SourceID:    sourceID,
				Version:     version,
				Ordinal:     ordinal,
				HeadingPath: currentHeadingPath(headings),
				Content:     body,
				StartOffset: start,
				EndOffset:   end,
				ContentHash: hex.EncodeToString(hash[:]),
			})
		}
		pending = byteRange{start: -1, end: -1}
	}
	addRange := func(candidate byteRange) {
		start, end := trimRange(content, candidate.start, candidate.end)
		if end <= start {
			return
		}
		if pending.start >= 0 {
			currentStart, currentEnd := trimRange(content, pending.start, pending.end)
			currentRunes := utf8.RuneCount(content[currentStart:currentEnd])
			_, nextEnd := trimRange(content, start, end)
			combinedRunes := utf8.RuneCount(content[currentStart:nextEnd])
			if currentRunes >= TargetChunkRunes || combinedRunes > MaxChunkRunes {
				flush()
			}
		}
		if pending.start < 0 {
			pending = byteRange{start: start, end: end}
			return
		}
		pending.end = end
	}

	for node := document.FirstChild(); node != nil; node = node.NextSibling() {
		if heading, ok := node.(*ast.Heading); ok {
			flush()
			title := strings.TrimSpace(string(heading.Text(content)))
			for len(headings) > 0 && headings[len(headings)-1].level >= heading.Level {
				headings = headings[:len(headings)-1]
			}
			headings = append(headings, headingEntry{level: heading.Level, title: title})
			continue
		}
		ranges := nodeRanges(node, content)
		for _, current := range ranges {
			for _, piece := range splitRange(content, current) {
				addRange(piece)
			}
		}
	}
	flush()
	return chunks
}

func chunkID(sourceID, version string, ordinal int) string {
	payload := fmt.Sprintf("%s\x00%s\x00%d\x00%s", sourceID, version, ordinal, domain.ChunkerVersion)
	sum := sha256.Sum256([]byte(payload))
	return "chunk_" + hex.EncodeToString(sum[:16])
}

func currentHeadingPath(headings []headingEntry) []string {
	path := make([]string, 0, len(headings))
	for _, heading := range headings {
		if heading.title != "" {
			path = append(path, heading.title)
		}
	}
	return path
}

func nodeRanges(node ast.Node, source []byte) []byteRange {
	lines := node.Lines()
	if lines == nil || lines.Len() == 0 {
		minimum, maximum := descendantTextBounds(node)
		if minimum < 0 || maximum <= minimum {
			return nil
		}
		return []byteRange{{
			start: lineStartAt(source, minimum),
			end:   includeLineAt(source, maximum),
		}}
	}
	start := lines.At(0).Start
	end := lines.At(lines.Len() - 1).Stop
	if node.Kind() == ast.KindFencedCodeBlock {
		start = previousLineStart(source, start)
		end = includeLineAt(source, end)
	}
	if end <= start {
		return nil
	}
	return []byteRange{{start: start, end: end}}
}

func descendantTextBounds(node ast.Node) (int, int) {
	minimum := -1
	maximum := -1
	_ = ast.Walk(node, func(current ast.Node, entering bool) (ast.WalkStatus, error) {
		if !entering {
			return ast.WalkContinue, nil
		}
		value, ok := current.(*ast.Text)
		if !ok {
			return ast.WalkContinue, nil
		}
		if value.Segment.Start < minimum || minimum < 0 {
			minimum = value.Segment.Start
		}
		if value.Segment.Stop > maximum {
			maximum = value.Segment.Stop
		}
		return ast.WalkContinue, nil
	})
	return minimum, maximum
}

func lineStartAt(source []byte, offset int) int {
	if offset <= 0 {
		return 0
	}
	if offset > len(source) {
		offset = len(source)
	}
	index := bytes.LastIndexByte(source[:offset], '\n')
	if index < 0 {
		return 0
	}
	return index + 1
}

func previousLineStart(source []byte, offset int) int {
	if offset <= 0 {
		return 0
	}
	searchEnd := offset
	if searchEnd > len(source) {
		searchEnd = len(source)
	}
	index := bytes.LastIndexByte(source[:searchEnd-1], '\n')
	if index < 0 {
		return 0
	}
	return index + 1
}

func includeLineAt(source []byte, offset int) int {
	if offset < 0 {
		return 0
	}
	if offset >= len(source) {
		return len(source)
	}
	index := bytes.IndexByte(source[offset:], '\n')
	if index < 0 {
		return len(source)
	}
	return offset + index + 1
}

func splitRange(source []byte, current byteRange) []byteRange {
	start, end := trimRange(source, current.start, current.end)
	if end <= start || utf8.RuneCount(source[start:end]) <= MaxChunkRunes {
		return []byteRange{{start: start, end: end}}
	}

	pieces := make([]byteRange, 0)
	position := start
	for position < end {
		lineEnd := end
		if newline := bytes.IndexByte(source[position:end], '\n'); newline >= 0 {
			lineEnd = position + newline + 1
		}
		lineStart, lineStop := trimRange(source, position, lineEnd)
		if lineStop > lineStart {
			if utf8.RuneCount(source[lineStart:lineStop]) > MaxChunkRunes {
				pieces = append(pieces, splitByRunes(source, lineStart, lineStop)...)
			} else {
				pieces = append(pieces, byteRange{start: lineStart, end: lineStop})
			}
		}
		position = lineEnd
	}
	return pieces
}

func splitByRunes(source []byte, start, end int) []byteRange {
	pieces := make([]byteRange, 0)
	position := start
	for position < end {
		count := 0
		cursor := position
		for cursor < end && count < MaxChunkRunes {
			_, size := utf8.DecodeRune(source[cursor:end])
			if size == 0 {
				break
			}
			cursor += size
			count++
		}
		if cursor == position {
			break
		}
		pieces = append(pieces, byteRange{start: position, end: cursor})
		position = cursor
	}
	return pieces
}

func trimRange(source []byte, start, end int) (int, int) {
	if start < 0 {
		start = 0
	}
	if end > len(source) {
		end = len(source)
	}
	for start < end && isTrimByte(source[start]) {
		start++
	}
	for end > start && isTrimByte(source[end-1]) {
		end--
	}
	return start, end
}

func isTrimByte(value byte) bool {
	return value == ' ' || value == '\t' || value == '\r' || value == '\n'
}
