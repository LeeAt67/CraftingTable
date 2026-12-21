package domain

type Error struct {
	Code      string `json:"code"`
	Kind      string `json:"kind"`
	Message   string `json:"message"`
	Retryable bool   `json:"retryable"`
}

func (e Error) Error() string {
	return e.Message
}

func NewError(code, kind, message string, retryable bool) Error {
	return Error{
		Code:      code,
		Kind:      kind,
		Message:   message,
		Retryable: retryable,
	}
}
