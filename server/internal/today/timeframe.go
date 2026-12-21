package today

import (
	"strings"
	"time"
)

// 固定宽度 UTC 才能让 SQLite TEXT 的 BINARY collation 排序等价于时间排序。
const timestampLayout = "2006-01-02T15:04:05.000Z"

const dateLayout = "2006-01-02"

type DayRange struct {
	Start string
	End   string
}

func FormatTimestamp(value time.Time) string {
	return value.UTC().Format(timestampLayout)
}

func ResolveDayRange(date, timezone string, now time.Time) (DayRange, string) {
	location := now.Location()
	if value := strings.TrimSpace(timezone); value != "" {
		loaded, err := time.LoadLocation(value)
		if err != nil {
			return DayRange{}, "tz 必须是 IANA 时区名称"
		}
		location = loaded
	}

	day := now.In(location)
	if value := strings.TrimSpace(date); value != "" {
		parsed, err := time.ParseInLocation(dateLayout, value, location)
		if err != nil {
			return DayRange{}, "date 必须是 YYYY-MM-DD"
		}
		day = parsed
	}

	// 每天重新计算本地零点，夏令时切换日会得到 23 或 25 小时的真实长度。
	start := time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, location)
	end := time.Date(day.Year(), day.Month(), day.Day()+1, 0, 0, 0, 0, location)
	return DayRange{
		Start: FormatTimestamp(start),
		End:   FormatTimestamp(end),
	}, ""
}

func NormalizeTimestamp(value *string) (*string, string) {
	raw := trimmedValue(value)
	if raw == "" {
		return nil, ""
	}
	parsed, err := time.Parse(time.RFC3339, raw)
	if err != nil {
		return nil, "不是合法的 ISO 8601 时间"
	}
	normalized := FormatTimestamp(parsed)
	return &normalized, ""
}

func NormalizeOptionalTimestamp(value *string) (*string, string) {
	if value == nil {
		return nil, ""
	}
	if trimmedValue(value) == "" {
		cleared := ""
		return &cleared, ""
	}
	return NormalizeTimestamp(value)
}

func TimeRangeProblem(startAt, endAt *string) string {
	start := trimmedValue(startAt)
	end := trimmedValue(endAt)
	if end == "" {
		return ""
	}
	if start == "" {
		return "填写结束时间时必须填写开始时间"
	}
	startTime, startErr := time.Parse(time.RFC3339, start)
	endTime, endErr := time.Parse(time.RFC3339, end)
	if startErr != nil || endErr != nil {
		return "不是合法的 ISO 8601 时间"
	}
	if !endTime.After(startTime) {
		return "结束时间必须晚于开始时间"
	}
	return ""
}

func trimmedValue(value *string) string {
	if value == nil {
		return ""
	}
	return strings.TrimSpace(*value)
}
