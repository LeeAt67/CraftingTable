package domain

type MemoryKind string

const (
	MemoryPreference MemoryKind = "preference"
	MemoryFact       MemoryKind = "fact"
	MemoryProfile    MemoryKind = "profile"
	MemoryBehavior   MemoryKind = "behavior"
	MemoryExperience MemoryKind = "experience"
)

type Memory struct {
	ID          string     `json:"id"`
	SessionID   string     `json:"sessionId"`
	Kind        MemoryKind `json:"kind"`
	Key         string     `json:"key,omitempty"`
	Content     string     `json:"content"`
	ContentHash string     `json:"contentHash"`
	SourceRunID string     `json:"sourceRunId,omitempty"`
	CreatedAt   string     `json:"createdAt"`
	UpdatedAt   string     `json:"updatedAt"`
}
