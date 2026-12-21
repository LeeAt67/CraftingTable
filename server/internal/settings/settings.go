package settings

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
)

type WeekStart string

const (
	WeekStartMonday WeekStart = "monday"
	WeekStartSunday WeekStart = "sunday"
)

type TimeFormat string

const (
	TimeFormat12Hour TimeFormat = "12h"
	TimeFormat24Hour TimeFormat = "24h"
)

var (
	ErrInvalidSettings  = errors.New("invalid settings")
	ErrCategoryNotFound = errors.New("settings category not found")
)

type ValidationError struct {
	Message string
}

func (e ValidationError) Error() string {
	return e.Message
}

type Settings struct {
	WeekStart         WeekStart  `json:"weekStart"`
	TimeFormat        TimeFormat `json:"timeFormat"`
	DefaultCategoryID *string    `json:"defaultCategoryId"`
	Version           int        `json:"version"`
}

type UpdateSettingsInput struct {
	WeekStart         *WeekStart
	TimeFormat        *TimeFormat
	DefaultCategoryID *OptionalString
}

type OptionalString struct {
	Set   bool
	Value *string
}

func (o *OptionalString) UnmarshalJSON(data []byte) error {
	o.Set = true
	if string(data) == "null" {
		o.Value = nil
		return nil
	}
	var value string
	if err := json.Unmarshal(data, &value); err != nil {
		return err
	}
	o.Value = &value
	return nil
}

func SetDefaultCategoryID(value *string) *OptionalString {
	return &OptionalString{Set: true, Value: value}
}

func Defaults() Settings {
	return Settings{
		WeekStart:  WeekStartMonday,
		TimeFormat: TimeFormat24Hour,
		Version:    1,
	}
}

func ValidateWeekStart(value WeekStart) bool {
	return value == WeekStartMonday || value == WeekStartSunday
}

func ValidateTimeFormat(value TimeFormat) bool {
	return value == TimeFormat12Hour || value == TimeFormat24Hour
}

func NormalizeCategoryID(value *string) (*string, string) {
	if value == nil {
		return nil, ""
	}
	trimmed := strings.TrimSpace(*value)
	if trimmed == "" {
		return nil, "默认分类不能为空"
	}
	return &trimmed, ""
}

type Repository interface {
	GetSettings(ctx context.Context) (Settings, error)
	UpdateSettings(ctx context.Context, input UpdateSettingsInput) (Settings, error)
}
