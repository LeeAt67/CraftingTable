package domain

import (
	"errors"
	"fmt"
)

// ConnectorErrorKind classifies source failures without leaking adapter text.
type ConnectorErrorKind string

const (
	ConnectorTransient         ConnectorErrorKind = "transient"
	ConnectorRateLimited       ConnectorErrorKind = "rate_limited"
	ConnectorCursorExpired     ConnectorErrorKind = "cursor_expired"
	ConnectorAuthRevoked       ConnectorErrorKind = "auth_revoked"
	ConnectorPermissionDenied  ConnectorErrorKind = "permission_denied"
	ConnectorUnsupportedSource ConnectorErrorKind = "unsupported_source"
)

var (
	ErrNotFound            = errors.New("knowledge resource not found")
	ErrConnectorNotFound   = errors.New("connector not found")
	ErrConnectorSearchable = errors.New("connector is not searchable")
	ErrSourceNotFound      = errors.New("source not found")
	ErrRevisionChanged     = errors.New("source revision changed")
	ErrUnavailable         = errors.New("knowledge service unavailable")
)

// ConnectorError is the normalized error returned by SourceConnector adapters.
type ConnectorError struct {
	Kind ConnectorErrorKind
	Code string
	Err  error
}

func (e *ConnectorError) Error() string {
	if e == nil {
		return ""
	}
	if e.Code != "" {
		return fmt.Sprintf("connector %s: %v", e.Code, e.Err)
	}
	if e.Err != nil {
		return fmt.Sprintf("connector %s: %v", e.Kind, e.Err)
	}
	return fmt.Sprintf("connector %s", e.Kind)
}

func (e *ConnectorError) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.Err
}
