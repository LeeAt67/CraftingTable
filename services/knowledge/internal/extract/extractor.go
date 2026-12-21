package extract

import (
	"errors"
	"mime"
	"strings"
	"unicode/utf8"
)

var (
	ErrUnsupportedMIME = errors.New("unsupported source MIME type")
	ErrInvalidUTF8     = errors.New("source content is not valid UTF-8")
)

type Extractor interface {
	Extract(mimeType string, content []byte) (string, error)
}

type textExtractor struct{}

func New() Extractor {
	return textExtractor{}
}

func (textExtractor) Extract(mimeType string, content []byte) (string, error) {
	mediaType, _, err := mime.ParseMediaType(mimeType)
	if err != nil {
		return "", ErrUnsupportedMIME
	}
	switch strings.ToLower(mediaType) {
	case "text/markdown", "text/x-markdown", "text/plain":
	default:
		return "", ErrUnsupportedMIME
	}
	if !utf8.Valid(content) {
		return "", ErrInvalidUTF8
	}
	return string(content), nil
}
