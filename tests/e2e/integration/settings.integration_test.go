package integration

import (
	"database/sql"
	"net/http"
	"testing"
)

type settingsResponse struct {
	WeekStart         string  `json:"weekStart"`
	TimeFormat        string  `json:"timeFormat"`
	DefaultCategoryID *string `json:"defaultCategoryId"`
	Version           int     `json:"version"`
}

type settingsEnvelope struct {
	Data settingsResponse `json:"data"`
}

func TestSettingsAPIReturnsDefaultsAndPersistsPartialUpdates(t *testing.T) {
	server := startServer(t, "")

	status, defaults := requestJSON[settingsEnvelope](
		t,
		http.MethodGet,
		server.URL("/api/v1/settings"),
		"",
	)
	if status != http.StatusOK {
		t.Fatalf("defaults status = %d, want 200", status)
	}
	if defaults.Data.WeekStart != "monday" ||
		defaults.Data.TimeFormat != "24h" ||
		defaults.Data.DefaultCategoryID != nil ||
		defaults.Data.Version != 1 {
		t.Fatalf("defaults = %#v", defaults.Data)
	}

	status, updated := requestJSON[settingsEnvelope](
		t,
		http.MethodPost,
		server.URL("/api/v1/settings/update"),
		`{"timeFormat":"12h","defaultCategoryId":"work"}`,
	)
	if status != http.StatusOK {
		t.Fatalf("update status = %d, want 200", status)
	}
	if updated.Data.WeekStart != "monday" ||
		updated.Data.TimeFormat != "12h" ||
		updated.Data.DefaultCategoryID == nil ||
		*updated.Data.DefaultCategoryID != "work" ||
		updated.Data.Version != 2 {
		t.Fatalf("updated = %#v", updated.Data)
	}

	status, unchanged := requestJSON[settingsEnvelope](
		t,
		http.MethodPost,
		server.URL("/api/v1/settings/update"),
		`{}`,
	)
	if status != http.StatusOK || unchanged.Data.Version != 2 {
		t.Fatalf("empty update = %d/%#v", status, unchanged.Data)
	}

	status, cleared := requestJSON[settingsEnvelope](
		t,
		http.MethodPost,
		server.URL("/api/v1/settings/update"),
		`{"defaultCategoryId":null,"weekStart":"sunday"}`,
	)
	if status != http.StatusOK ||
		cleared.Data.DefaultCategoryID != nil ||
		cleared.Data.WeekStart != "sunday" ||
		cleared.Data.TimeFormat != "12h" ||
		cleared.Data.Version != 3 {
		t.Fatalf("cleared = %d/%#v", status, cleared.Data)
	}
}

func TestSettingsAPIRejectsInvalidValues(t *testing.T) {
	server := startServer(t, "")

	for _, body := range []string{
		`{"weekStart":"friday"}`,
		`{"timeFormat":"36h"}`,
		`{"defaultCategoryId":""}`,
		`{"defaultCategoryId":"missing"}`,
	} {
		status, failure := requestJSON[errorEnvelope](
			t,
			http.MethodPost,
			server.URL("/api/v1/settings/update"),
			body,
		)
		if status != http.StatusBadRequest ||
			failure.Error.Code != "VALIDATION_ERROR" {
			t.Fatalf("%s = %d/%#v", body, status, failure.Error)
		}
	}
}

func TestSettingsSurviveRestartWithoutWritingAgentState(t *testing.T) {
	databasePath := t.TempDir() + "/settings-persistence.sqlite"
	first := startServerWithDatabase(t, "", databasePath)
	if status, _ := requestJSON[settingsEnvelope](
		t,
		http.MethodPost,
		first.URL("/api/v1/settings/update"),
		`{"timeFormat":"12h"}`,
	); status != http.StatusOK {
		t.Fatalf("update status = %d", status)
	}
	first.Close()

	reopened := startServerWithDatabase(t, "", databasePath)
	status, loaded := requestJSON[settingsEnvelope](
		t,
		http.MethodGet,
		reopened.URL("/api/v1/settings"),
		"",
	)
	if status != http.StatusOK || loaded.Data.TimeFormat != "12h" {
		t.Fatalf("loaded after restart = %d/%#v", status, loaded.Data)
	}

	db, err := sql.Open("sqlite", databasePath)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, table := range []string{
		"agent_sessions",
		"agent_messages",
		"agent_runs",
		"agent_run_events",
		"agent_tool_invocations",
	} {
		var count int
		if err := db.QueryRow("SELECT COUNT(*) FROM " + table).Scan(&count); err != nil {
			t.Fatalf("count %s: %v", table, err)
		}
		if count != 0 {
			t.Fatalf("%s rows after settings update = %d, want 0", table, count)
		}
	}
}
