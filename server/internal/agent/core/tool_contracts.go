package core

import (
	"context"
	"encoding/json"
	"time"
)

type ToolDefinition struct {
	Name           string
	Namespace      string
	Version        string
	Title          string
	Description    string
	InputSchema    json.RawMessage
	ReadOnly       bool
	Idempotent     bool
	Timeout        time.Duration
	MaxInputBytes  int
	MaxResultBytes int
}

type ToolHandler func(context.Context, json.RawMessage) (ToolResult, error)

type Tool struct {
	Definition ToolDefinition
	Handler    ToolHandler
}

type ToolCall struct {
	ID             string
	ProviderCallID string
	RunID          string
	StepID         string
	Name           string
	Version        string
	Arguments      json.RawMessage
	ArgumentsHash  string
}

type ToolResultContent struct {
	Type string `json:"type"`
	Text string `json:"text,omitempty"`
	JSON any    `json:"json,omitempty"`
}

type ToolResult struct {
	CallID       string              `json:"callId,omitempty"`
	Content      []ToolResultContent `json:"content"`
	IsError      bool                `json:"isError"`
	Error        *ToolError          `json:"error,omitempty"`
	Truncated    bool                `json:"truncated"`
	EncodedBytes int                 `json:"encodedBytes"`
	CreatedAt    string              `json:"createdAt,omitempty"`
	Activation   *ToolActivation     `json:"activation,omitempty"`
}

type ToolActivation struct {
	SkillName    string   `json:"skillName"`
	SkillVersion string   `json:"skillVersion"`
	ToolNames    []string `json:"toolNames"`
}

type ToolError struct {
	Code      string `json:"code"`
	Kind      string `json:"kind"`
	Message   string `json:"message"`
	Retryable bool   `json:"retryable"`
	Hint      string `json:"hint,omitempty"`
}

func (e ToolError) Error() string {
	return e.Message
}

type ProviderToolDefinition struct {
	Type     string               `json:"type"`
	Function ProviderFunctionTool `json:"function"`
}

type ProviderFunctionTool struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Parameters  json.RawMessage `json:"parameters"`
}
