package embedding

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
)

const (
	InputTemplateVersion = "title-heading-content-v1"
	PreprocessVersion    = "nfkc-fold-v1"
)

type Profile struct {
	ID                string
	Provider          string
	Model             string
	Dimensions        int
	EndpointIdentity  string
	TemplateVersion   string
	PreprocessVersion string
}

func BuildProfile(
	provider string,
	baseURL string,
	model string,
	dimensions int,
) (Profile, error) {
	provider = strings.TrimSpace(provider)
	model = strings.TrimSpace(model)
	if provider == "" || model == "" || dimensions <= 0 {
		return Profile{}, ErrInvalidConfig
	}
	endpoint, err := canonicalEndpoint(baseURL)
	if err != nil {
		return Profile{}, err
	}
	profile := Profile{
		Provider:          provider,
		Model:             model,
		Dimensions:        dimensions,
		EndpointIdentity:  endpoint,
		TemplateVersion:   InputTemplateVersion,
		PreprocessVersion: PreprocessVersion,
	}
	payload, err := json.Marshal(struct {
		Provider          string `json:"provider"`
		Model             string `json:"model"`
		Dimensions        int    `json:"dimensions"`
		EndpointIdentity  string `json:"endpointIdentity"`
		TemplateVersion   string `json:"templateVersion"`
		PreprocessVersion string `json:"preprocessVersion"`
	}{
		Provider:          profile.Provider,
		Model:             profile.Model,
		Dimensions:        profile.Dimensions,
		EndpointIdentity:  profile.EndpointIdentity,
		TemplateVersion:   profile.TemplateVersion,
		PreprocessVersion: profile.PreprocessVersion,
	})
	if err != nil {
		return Profile{}, fmt.Errorf("encode embedding profile: %w", err)
	}
	sum := sha256.Sum256(payload)
	profile.ID = hex.EncodeToString(sum[:16])
	return profile, nil
}

func canonicalEndpoint(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", ErrInvalidConfig
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return "", ErrInvalidConfig
	}
	if parsed.User != nil {
		return "", ErrInvalidConfig
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "http" && scheme != "https" {
		return "", ErrInvalidConfig
	}
	host := strings.ToLower(parsed.Host)
	path := strings.TrimRight(parsed.EscapedPath(), "/")
	if path == "/" {
		path = ""
	}
	return scheme + "://" + host + path, nil
}

func Input(title string, headingPath []string, content string) string {
	parts := []string{strings.TrimSpace(title)}
	if len(headingPath) > 0 {
		parts = append(parts, strings.Join(headingPath, " / "))
	}
	parts = append(parts, content)
	return strings.Join(parts, "\n\n")
}

func HashInput(value string) string {
	sum := sha256.Sum256([]byte(value))
	return hex.EncodeToString(sum[:])
}

func validateEndpointForTransport(endpoint string) error {
	parsed, err := url.Parse(endpoint)
	if err != nil {
		return ErrInvalidConfig
	}
	if parsed.Scheme == "https" {
		return nil
	}
	host := parsed.Hostname()
	if strings.EqualFold(host, "localhost") || host == "::1" || host == "127.0.0.1" {
		return nil
	}
	return errors.Join(ErrInvalidConfig, errors.New("remote embedding endpoint requires HTTPS"))
}
