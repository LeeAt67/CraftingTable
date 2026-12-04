ALTER TABLE agent_tool_invocations
ADD COLUMN skill_name TEXT NOT NULL DEFAULT '';

ALTER TABLE agent_tool_invocations
ADD COLUMN skill_version TEXT NOT NULL DEFAULT '';
