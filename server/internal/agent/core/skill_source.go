package core

// SkillToolSource resolves the tools exposed after Run-scoped Skill loads.
type SkillToolSource interface {
	ProviderTools(loadedSkills map[string]struct{}) []ProviderToolDefinition
}

// SkillRuntime owns both the complete Tool Registry and Run-scoped exposure.
type SkillRuntime interface {
	SkillToolSource
	ToolRegistry() *ToolRegistry
}
