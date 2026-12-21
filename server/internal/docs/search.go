package docs

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	DefaultSearchLimit = 20
	MaxSearchLimit     = 50
	MaxQueryRunes      = 100
)

var uuidPattern = regexp.MustCompile(
	`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`,
)

type SearchCursor struct {
	Rank      int    `json:"rank"`
	UpdatedAt string `json:"updatedAt"`
	ID        string `json:"id"`
	QueryHash string `json:"qHash"`
}

type SearchInput struct {
	Query     string
	Limit     int
	Cursor    *SearchCursor
	QueryHash string
}

type SearchHit struct {
	ID        string   `json:"id"`
	Kind      NodeKind `json:"kind"`
	Title     string   `json:"title"`
	ParentID  *string  `json:"parentId"`
	Path      []string `json:"path"`
	UpdatedAt string   `json:"updatedAt"`
}

type SearchPage struct {
	Items      []SearchHit
	NextCursor *string
}

func QueryHash(query string) string {
	normalized := strings.ToLower(strings.TrimSpace(query))
	sum := sha256.Sum256([]byte(normalized))
	return hex.EncodeToString(sum[:8])
}

func EncodeCursor(cursor SearchCursor) string {
	payload, err := json.Marshal(cursor)
	if err != nil {
		return ""
	}
	return base64.RawURLEncoding.EncodeToString(payload)
}

func DecodeCursor(raw string, query string) (*SearchCursor, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, ErrInvalidCursor
	}
	decoded, err := base64.RawURLEncoding.DecodeString(raw)
	if err != nil {
		return nil, ErrInvalidCursor
	}
	var cursor SearchCursor
	if err := json.Unmarshal(decoded, &cursor); err != nil {
		return nil, ErrInvalidCursor
	}
	if cursor.Rank != 0 && cursor.Rank != 1 {
		return nil, ErrInvalidCursor
	}
	if !uuidPattern.MatchString(cursor.ID) {
		return nil, ErrInvalidCursor
	}
	if _, err := time.Parse(time.RFC3339Nano, cursor.UpdatedAt); err != nil {
		return nil, ErrInvalidCursor
	}
	if cursor.QueryHash != QueryHash(query) {
		return nil, ErrInvalidCursor
	}
	return &cursor, nil
}

func NormalizeQuery(raw string) (string, error) {
	query := strings.TrimSpace(raw)
	if query == "" {
		return "", nil
	}
	if utf8.RuneCountInString(query) > MaxQueryRunes {
		return "", ErrInvalidInput
	}
	return query, nil
}

func NormalizeLimit(limit int) int {
	if limit <= 0 {
		return DefaultSearchLimit
	}
	if limit > MaxSearchLimit {
		return MaxSearchLimit
	}
	return limit
}

func LikePattern(query string) string {
	escaped := strings.ReplaceAll(query, `\`, `\\`)
	escaped = strings.ReplaceAll(escaped, `%`, `\%`)
	escaped = strings.ReplaceAll(escaped, `_`, `\_`)
	return escaped
}
