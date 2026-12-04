package integration

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/leeat/craftingtable/server/testkit"
)

func createSkillToolService(
	t *testing.T,
	store *testkit.SQLiteStore,
	baseURL string,
	config testkit.RuntimeConfig,
) *testkit.Service {
	t.Helper()
	todayTools, err := testkit.NewTodayTools(store, func() time.Time {
		return time.Date(
			2026,
			time.November,
			6,
			8,
			0,
			0,
			0,
			time.UTC,
		)
	})
	if err != nil {
		t.Fatalf("NewTodayTools() error = %v", err)
	}
	skills, err := testkit.NewSkillRegistry([]testkit.SkillDefinition{{
		Name:         "today",
		Title:        "Today",
		Description:  "Read today's tasks and events.",
		Version:      "1.0.0",
		Instructions: "Use read-only Today tools and never invent an item.",
		Tools: []string{
			"today_search",
			"today_get_item",
			"today_summary",
		},
	}}, todayTools)
	if err != nil {
		t.Fatalf("NewSkillRegistry() error = %v", err)
	}
	provider := testkit.NewOpenAICompatible(testkit.OpenAICompatibleConfig{
		BaseURL: baseURL,
		APIKey:  "test-key",
		Model:   "skill-model",
	})
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	return testkit.NewServiceWithSkills(
		store,
		provider,
		skills,
		logger,
		config,
	)
}

func TestSkillLoadExposesOnlyEnabledToolsOnNextModelStep(t *testing.T) {
	ctx := context.Background()
	db, err := testkit.OpenSQLite(
		ctx,
		filepath.Join(t.TempDir(), "skill-load.sqlite"),
	)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	startAt := "2026-11-06T09:00:00Z"
	item, err := db.CreateItem(ctx, todayCreateInput("Skill report", &startAt, nil))
	if err != nil {
		t.Fatal(err)
	}
	provider := &toolHTTPProvider{}
	provider.handler = func(
		index int,
		_ testkit.ModelRequest,
		w http.ResponseWriter,
	) {
		switch index {
		case 0:
			_, _ = io.WriteString(w, toolCallScript(struct {
				ID        string
				Name      string
				Arguments string
			}{
				ID:        "call-skill-load",
				Name:      "skill_load",
				Arguments: `{"name":"today"}`,
			}))
		case 1:
			_, _ = io.WriteString(w, toolCallScript(struct {
				ID        string
				Name      string
				Arguments string
			}{
				ID:        "call-today-search",
				Name:      "today_search",
				Arguments: `{"date":"2026-11-06","timezone":"Asia/Shanghai"}`,
			}))
		default:
			_, _ = io.WriteString(w, textScript("已通过 Today Skill 查询。"))
		}
	}
	server := httptest.NewServer(provider)
	defer server.Close()

	config := testkit.DefaultRuntimeConfig()
	config.MaxModelSteps = 4
	config.MaxToolCalls = 8
	service := createSkillToolService(t, db, server.URL+"/v1", config)
	run := sendToolTestMessage(t, service, "skill-load")
	waitForFinish(t, service, run.SessionID, run.RunID)

	if provider.requestCount() != 3 {
		t.Fatalf("provider calls = %d, want 3", provider.requestCount())
	}
	firstNames := providerToolNames(provider.request(0).Tools)
	if len(firstNames) != 1 || firstNames[0] != "skill_load" {
		t.Fatalf("first model tools = %v, want [skill_load]", firstNames)
	}
	secondNames := providerToolNames(provider.request(1).Tools)
	for _, name := range []string{
		"skill_load",
		"today_search",
		"today_get_item",
		"today_summary",
	} {
		if !containsString(secondNames, name) {
			t.Fatalf(
				"second model tools = %v, missing %s; messages = %#v",
				secondNames,
				name,
				provider.request(1).Messages,
			)
		}
	}
	if !requestContainsToolResult(
		provider.request(1),
		"call-skill-load",
		"never invent an item",
	) {
		t.Fatalf(
			"second model request missing Skill instructions: %#v",
			provider.request(1),
		)
	}
	if !requestContainsToolResult(
		provider.request(2),
		"call-today-search",
		item.Title,
	) {
		t.Fatalf(
			"third model request missing Today tool result: %#v",
			provider.request(2),
		)
	}
}

func TestUnknownSkillReturnsStableNotFoundWithoutActivation(t *testing.T) {
	ctx := context.Background()
	db, err := testkit.OpenSQLite(
		ctx,
		filepath.Join(t.TempDir(), "skill-not-found.sqlite"),
	)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	provider := &toolHTTPProvider{}
	provider.handler = func(
		index int,
		_ testkit.ModelRequest,
		w http.ResponseWriter,
	) {
		if index == 0 {
			_, _ = io.WriteString(w, toolCallScript(struct {
				ID        string
				Name      string
				Arguments string
			}{
				ID:        "call-missing-skill",
				Name:      "skill_load",
				Arguments: `{"name":"missing"}`,
			}))
			return
		}
		_, _ = io.WriteString(w, textScript("没有可用技能。"))
	}
	server := httptest.NewServer(provider)
	defer server.Close()

	config := testkit.DefaultRuntimeConfig()
	config.MaxModelSteps = 3
	config.MaxToolCalls = 4
	service := createSkillToolService(t, db, server.URL+"/v1", config)
	run := sendToolTestMessage(t, service, "unknown-skill")
	waitForFinish(t, service, run.SessionID, run.RunID)

	second := provider.request(1)
	if !requestContainsToolResult(
		second,
		"call-missing-skill",
		"SKILL_NOT_FOUND",
	) {
		t.Fatalf("unknown Skill was not rejected with SKILL_NOT_FOUND: %#v", second)
	}
	if len(second.Tools) != 1 || second.Tools[0].Function.Name != "skill_load" {
		t.Fatalf("unknown Skill exposed tools: %v", providerToolNames(second.Tools))
	}
}

func TestHiddenToolReturnsNotFoundUntilSkillIsLoaded(t *testing.T) {
	ctx := context.Background()
	db, err := testkit.OpenSQLite(
		ctx,
		filepath.Join(t.TempDir(), "hidden-tool.sqlite"),
	)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	provider := &toolHTTPProvider{}
	provider.handler = func(
		index int,
		_ testkit.ModelRequest,
		w http.ResponseWriter,
	) {
		if index == 0 {
			_, _ = io.WriteString(w, toolCallScript(struct {
				ID        string
				Name      string
				Arguments string
			}{
				ID:        "call-hidden-tool",
				Name:      "today_search",
				Arguments: `{"date":"2026-11-06","timezone":"Asia/Shanghai"}`,
			}))
			return
		}
		_, _ = io.WriteString(w, textScript("工具尚未加载。"))
	}
	server := httptest.NewServer(provider)
	defer server.Close()

	config := testkit.DefaultRuntimeConfig()
	config.MaxModelSteps = 3
	config.MaxToolCalls = 4
	service := createSkillToolService(t, db, server.URL+"/v1", config)
	run := sendToolTestMessage(t, service, "hidden-tool")
	waitForFinish(t, service, run.SessionID, run.RunID)

	second := provider.request(1)
	if !requestContainsToolResult(
		second,
		"call-hidden-tool",
		"TOOL_NOT_FOUND",
	) {
		t.Fatalf("hidden tool was executed before activation: %#v", second)
	}
}

func TestLoadedSkillsDoNotLeakAcrossRuns(t *testing.T) {
	ctx := context.Background()
	db, err := testkit.OpenSQLite(
		ctx,
		filepath.Join(t.TempDir(), "skill-run-isolation.sqlite"),
	)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	provider := &toolHTTPProvider{}
	provider.handler = func(
		index int,
		_ testkit.ModelRequest,
		w http.ResponseWriter,
	) {
		switch index {
		case 0:
			_, _ = io.WriteString(w, toolCallScript(struct {
				ID        string
				Name      string
				Arguments string
			}{
				ID:        "call-load-first-run",
				Name:      "skill_load",
				Arguments: `{"name":"today"}`,
			}))
		default:
			_, _ = io.WriteString(w, textScript("完成。"))
		}
	}
	server := httptest.NewServer(provider)
	defer server.Close()

	config := testkit.DefaultRuntimeConfig()
	config.MaxModelSteps = 3
	config.MaxToolCalls = 4
	service := createSkillToolService(t, db, server.URL+"/v1", config)

	first := sendToolTestMessage(t, service, "isolation-first")
	waitForFinish(t, service, first.SessionID, first.RunID)
	second := sendToolTestMessage(t, service, "isolation-second")
	waitForFinish(t, service, second.SessionID, second.RunID)

	firstTools := providerToolNames(provider.request(0).Tools)
	secondTools := providerToolNames(provider.request(2).Tools)
	if len(firstTools) != 1 || firstTools[0] != "skill_load" {
		t.Fatalf("first Run initial tools = %v", firstTools)
	}
	if len(secondTools) != 1 || secondTools[0] != "skill_load" {
		t.Fatalf("Skill leaked into second Run: %v", secondTools)
	}
}

func TestToolReActLoopEmitsLiveToolEvents(t *testing.T) {
	ctx := context.Background()
	db, err := testkit.OpenSQLite(
		ctx,
		filepath.Join(t.TempDir(), "skill-live-events.sqlite"),
	)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	provider := &toolHTTPProvider{}
	provider.handler = func(
		index int,
		_ testkit.ModelRequest,
		w http.ResponseWriter,
	) {
		switch index {
		case 0:
			_, _ = io.WriteString(w, toolCallScript(struct {
				ID        string
				Name      string
				Arguments string
			}{
				ID:        "live-skill-load",
				Name:      "skill_load",
				Arguments: `{"name":"today"}`,
			}))
		case 1:
			_, _ = io.WriteString(w, toolCallScript(struct {
				ID        string
				Name      string
				Arguments string
			}{
				ID:        "live-today-summary",
				Name:      "today_summary",
				Arguments: `{"date":"2026-11-06","timezone":"Asia/Shanghai"}`,
			}))
		default:
			_, _ = io.WriteString(w, textScript("总结完成。"))
		}
	}
	server := httptest.NewServer(provider)
	defer server.Close()

	config := testkit.DefaultRuntimeConfig()
	config.MaxModelSteps = 4
	config.MaxToolCalls = 8
	service := createSkillToolService(t, db, server.URL+"/v1", config)
	run := sendToolTestMessage(t, service, "skill-live-events")
	events, cancel, err := service.SubscribeRun(run.RunID, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer cancel()

	var starts, results int
	var summaryResult bool
	timeout := time.After(5 * time.Second)
	for {
		select {
		case <-timeout:
			t.Fatal("timed out waiting for live tool events")
		case chunk := <-events:
			switch chunk.Kind {
			case testkit.StreamToolCallStart:
				starts++
			case testkit.StreamToolCallResult:
				results++
				if chunk.ToolName == "today_summary" &&
					chunk.ToolResult != nil &&
					!chunk.ToolResult.IsError {
					summaryResult = true
				}
			case testkit.StreamFinish:
				if starts != 2 || results != 2 || !summaryResult {
					t.Fatalf(
						"tool stream starts=%d results=%d summary=%v",
						starts,
						results,
						summaryResult,
					)
				}
				return
			}
		}
	}
}

func providerToolNames(
	tools []testkit.ProviderToolDefinition,
) []string {
	names := make([]string, 0, len(tools))
	for _, tool := range tools {
		names = append(names, tool.Function.Name)
	}
	return names
}

func containsString(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}
