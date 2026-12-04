// Package skills provides immutable Agent Skill definitions and lazy tool exposure.
package skills

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/leeat/craftingtable/server/internal/agent/core"
)

const skillLoadToolName = "skill_load"

var skillNamePattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// Definition is one immutable, startup-validated Agent Skill.
type Definition struct {
	Name         string
	Title        string
	Description  string
	Version      string
	Instructions string
	Tools        []string
}

// Registry owns the static Skill catalog and its meta tool.
type Registry struct {
	skills map[string]Definition
	order  []string
	tools  *core.ToolRegistry
	load   core.Tool
}

// NewRegistry validates Skills and every tool they expose.
func NewRegistry(
	definitions []Definition,
	tools []core.Tool,
) (*Registry, error) {
	registry := &Registry{
		skills: make(map[string]Definition, len(definitions)),
		order:  make([]string, 0, len(definitions)),
	}
	availableTools := make(map[string]struct{})
	for _, tool := range tools {
		availableTools[tool.Definition.Name] = struct{}{}
	}
	for index, candidate := range definitions {
		definition, err := normalizeDefinition(candidate, availableTools)
		if err != nil {
			return nil, fmt.Errorf("skill %d: %w", index, err)
		}
		if _, exists := registry.skills[definition.Name]; exists {
			return nil, fmt.Errorf("duplicate skill name %q", definition.Name)
		}
		registry.skills[definition.Name] = definition
		registry.order = append(registry.order, definition.Name)
	}
	sort.Strings(registry.order)
	load, err := registry.buildLoadTool()
	if err != nil {
		return nil, err
	}
	registry.load = load
	compiledTools, err := core.NewToolRegistry(
		append(append([]core.Tool(nil), tools...), load),
	)
	if err != nil {
		return nil, fmt.Errorf("compile skill tool registry: %w", err)
	}
	registry.tools = compiledTools
	return registry, nil
}

func normalizeDefinition(
	candidate Definition,
	availableTools map[string]struct{},
) (Definition, error) {
	definition := candidate
	definition.Name = strings.TrimSpace(definition.Name)
	definition.Title = strings.TrimSpace(definition.Title)
	definition.Description = strings.TrimSpace(definition.Description)
	definition.Version = strings.TrimSpace(definition.Version)
	definition.Instructions = strings.TrimSpace(definition.Instructions)
	switch {
	case !skillNamePattern.MatchString(definition.Name):
		return Definition{}, fmt.Errorf("name must match %s", skillNamePattern)
	case definition.Version == "":
		return Definition{}, fmt.Errorf("version is required")
	case definition.Instructions == "":
		return Definition{}, fmt.Errorf("instructions are required")
	case len(definition.Tools) == 0:
		return Definition{}, fmt.Errorf("at least one tool is required")
	}
	seen := make(map[string]struct{}, len(definition.Tools))
	tools := make([]string, 0, len(definition.Tools))
	for _, rawName := range definition.Tools {
		name := strings.TrimSpace(rawName)
		if name == skillLoadToolName {
			return Definition{}, fmt.Errorf("%s is reserved", skillLoadToolName)
		}
		if _, exists := seen[name]; exists {
			return Definition{}, fmt.Errorf("duplicate tool %q", name)
		}
		if _, exists := availableTools[name]; !exists {
			return Definition{}, fmt.Errorf("tool %q is not registered", name)
		}
		seen[name] = struct{}{}
		tools = append(tools, name)
	}
	sort.Strings(tools)
	definition.Tools = tools
	return definition, nil
}

func (r *Registry) buildLoadTool() (core.Tool, error) {
	names := make([]string, 0, len(r.order))
	descriptions := make([]string, 0, len(r.order))
	for _, name := range r.order {
		definition := r.skills[name]
		names = append(names, name)
		descriptions = append(
			descriptions,
			name+": "+definition.Description,
		)
	}
	schema, err := json.Marshal(map[string]any{
		"type": "object",
		"properties": map[string]any{
			"name": map[string]any{
				"type": "string",
			},
		},
		"required":             []string{"name"},
		"additionalProperties": false,
	})
	if err != nil {
		return core.Tool{}, fmt.Errorf("encode skill_load schema: %w", err)
	}
	description := "Load one approved Agent Skill by exact name. " +
		"Loaded tools become available on the next model step."
	if len(descriptions) > 0 {
		description += " Available Skills: " + strings.Join(descriptions, "; ")
	}
	return core.Tool{
		Definition: core.ToolDefinition{
			Name:           skillLoadToolName,
			Namespace:      "skill",
			Version:        "1.0.0",
			Title:          "Load an Agent Skill",
			Description:    description,
			InputSchema:    schema,
			ReadOnly:       true,
			Idempotent:     true,
			Timeout:        2 * time.Second,
			MaxInputBytes:  4 * 1024,
			MaxResultBytes: 128 * 1024,
		},
		Handler: r.loadHandler,
	}, nil
}

func (r *Registry) loadHandler(
	_ context.Context,
	arguments json.RawMessage,
) (core.ToolResult, error) {
	var input struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(arguments, &input); err != nil {
		return core.ToolResult{}, invalidRequestError()
	}
	definition, exists := r.skills[input.Name]
	if !exists {
		return core.ToolResult{}, core.ToolError{
			Code:      "SKILL_NOT_FOUND",
			Kind:      "not_found",
			Message:   "Skill 不存在",
			Retryable: false,
			Hint:      input.Name,
		}
	}
	return core.ToolResult{
		Content: []core.ToolResultContent{{
			Type: "json",
			JSON: map[string]any{
				"skill": map[string]any{
					"name":         definition.Name,
					"version":      definition.Version,
					"instructions": definition.Instructions,
					"tools":        definition.Tools,
				},
			},
		}},
		Activation: &core.ToolActivation{
			SkillName:    definition.Name,
			SkillVersion: definition.Version,
			ToolNames:    append([]string(nil), definition.Tools...),
		},
	}, nil
}

func invalidRequestError() core.ToolError {
	return core.ToolError{
		Code:      "SKILL_ARGUMENTS_INVALID",
		Kind:      "validation",
		Message:   "Skill 参数无效",
		Retryable: false,
	}
}

// ProviderTools returns the meta tool plus tools from Run-loaded Skills.
func (r *Registry) ProviderTools(
	loadedSkills map[string]struct{},
) []core.ProviderToolDefinition {
	if r == nil {
		return nil
	}
	names := []string{skillLoadToolName}
	for skillName := range loadedSkills {
		definition, exists := r.skills[skillName]
		if !exists {
			continue
		}
		names = append(names, definition.Tools...)
	}
	return r.tools.ProviderToolsFor(names)
}

// LoadTool returns the reserved meta tool for composition into a ToolRegistry.
func (r *Registry) LoadTool() core.Tool {
	if r == nil {
		return core.Tool{}
	}
	return r.load
}

// ToolRegistry returns the complete registry including skill_load.
func (r *Registry) ToolRegistry() *core.ToolRegistry {
	if r == nil {
		return nil
	}
	return r.tools
}
