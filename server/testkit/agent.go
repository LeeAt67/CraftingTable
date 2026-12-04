// Package testkit exposes the persistence boundary to integration tests
// without making implementation packages public.
package testkit

import (
	"github.com/leeat/craftingtable/server/internal/agent/core"
	"github.com/leeat/craftingtable/server/internal/agent/domain"
	"github.com/leeat/craftingtable/server/internal/platform/store"
)

type SQLiteStore = store.SQLiteStore

type CreateAgentSessionInput = store.CreateAgentSessionInput
type CreateAgentSendRunInput = store.CreateAgentSendRunInput
type FinalizeAgentRunInput = store.FinalizeAgentRunInput
type InterruptAgentRunInput = store.InterruptAgentRunInput
type CreateAgentModelStepRecord = core.CreateAgentModelStepRecord
type CompleteAgentModelStepRecord = core.CompleteAgentModelStepRecord
type BeginAgentToolCallRecord = core.BeginAgentToolCallRecord
type CompleteAgentToolCallRecord = core.CompleteAgentToolCallRecord
type UpdateAgentRunPartsRecord = core.UpdateAgentRunPartsRecord
type ContextMessage = domain.ContextMessage
type RunExecution = domain.RunExecution
type Run = domain.Run
type MessagePart = domain.MessagePart
type ToolResult = core.ToolResult
type ToolResultContent = core.ToolResultContent
type ToolError = core.ToolError
type CreateSessionRecord = core.CreateSessionRecord
type CreateSendRunRecord = core.CreateSendRunRecord

var OpenSQLite = store.OpenSQLite
var NewAgentError = domain.NewError
var MigrationContent = store.MigrationContent
var MigrationChecksum = store.MigrationChecksum

const (
	RunCompleted    = domain.RunCompleted
	RunInterrupted  = domain.RunInterrupted
	MessageComplete = domain.MessageComplete
	PartComplete    = domain.PartComplete
	PartInterrupted = domain.PartInterrupted
	PartText        = domain.PartText
	PartReasoning   = domain.PartReasoning
	PartError       = domain.PartError
)
