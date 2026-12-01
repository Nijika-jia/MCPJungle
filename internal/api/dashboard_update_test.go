package api

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	mcpserver "github.com/mark3labs/mcp-go/server"
	"github.com/mcpjungle/mcpjungle/internal/model"
	"github.com/mcpjungle/mcpjungle/internal/service/config"
	"github.com/mcpjungle/mcpjungle/internal/service/dashboard"
	"github.com/mcpjungle/mcpjungle/internal/service/mcp"
	"github.com/mcpjungle/mcpjungle/internal/telemetry"
	"github.com/mcpjungle/mcpjungle/pkg/testhelpers"
	"github.com/mcpjungle/mcpjungle/pkg/types"
	"github.com/stretchr/testify/require"
	"gorm.io/datatypes"
	"gorm.io/gorm"
)

func setupDashboardUpdateServer(t *testing.T, mode model.ServerMode) (*Server, *gorm.DB) {
	t.Helper()
	setup := testhelpers.SetupTestDB(t)
	t.Cleanup(setup.Cleanup)
	setup.CreateTestServerConfig(mode, true)
	proxy := mcpserver.NewMCPServer("dashboard-update-test", "0.0.1")
	sseProxy := mcpserver.NewMCPServer("dashboard-update-sse-test", "0.0.1")
	svc, err := mcp.NewMCPService(&mcp.ServiceConfig{
		DB: setup.DB, McpProxyServer: proxy, SseMcpProxyServer: sseProxy,
		Metrics: telemetry.NewNoopCustomMetrics(), McpServerInitReqTimeout: 1,
	})
	require.NoError(t, err)
	t.Cleanup(svc.Shutdown)
	apiServer, err := NewServer(&ServerOptions{
		MCPProxyServer: proxy, SseMcpProxyServer: sseProxy, MCPService: svc,
		ConfigService:    config.NewServerConfigService(setup.DB),
		DashboardService: dashboard.NewService(setup.DB, false),
		Metrics:          telemetry.NewNoopCustomMetrics(),
	})
	require.NoError(t, err)
	return apiServer, setup.DB
}

func patchDashboardServer(t *testing.T, s *Server, name, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPatch, "/api/dashboard/servers/"+name, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	s.Router().ServeHTTP(response, req)
	return response
}

func createDashboardUpdateHTTPServer(t *testing.T, db *gorm.DB) *model.McpServer {
	t.Helper()
	server, err := model.NewStreamableHTTPServer("editable", "old description",
		"https://example.invalid/mcp?token=query-secret", "saved-token",
		map[string]string{"Authorization": "Bearer saved-auth", "X-Keep": "saved-header", "X-Remove": "delete-me"},
		types.SessionModeStateful)
	require.NoError(t, err)
	require.NoError(t, db.Create(server).Error)
	require.NoError(t, db.Model(server).Update("enabled", false).Error)
	server.Enabled = false
	return server
}

func TestDashboardUpdateServerPreservesRegistrationAndSecrets(t *testing.T) {
	s, db := setupDashboardUpdateServer(t, model.ModeDev)
	original := createDashboardUpdateHTTPServer(t, db)
	tool := model.Tool{Name: "existing-tool", ServerID: original.ID, InputSchema: datatypes.JSON(`{"type":"object"}`)}
	prompt := model.Prompt{Name: "existing-prompt", ServerID: original.ID, Arguments: datatypes.JSON(`[]`)}
	resource := model.Resource{Name: "existing-resource", URI: "mcpj://res/editable/test", OriginalURI: "test://resource", ServerID: original.ID}
	group := model.ToolGroup{Name: "existing-group", IncludedServers: datatypes.JSON(`["editable"]`), IncludedTools: datatypes.JSON(`["editable__existing-tool"]`)}
	token := model.UpstreamOAuthToken{ServerName: original.Name, Transport: original.Transport, AccessToken: "oauth-access-secret", RefreshToken: "oauth-refresh-secret", ClientSecret: "oauth-client-secret"}
	pending := model.UpstreamOAuthPendingSession{SessionID: "existing-session", ServerName: original.Name, Transport: original.Transport, ServerInput: datatypes.JSON(`{}`), State: "state", CodeVerifier: "verifier", ExpiresAt: time.Now().Add(time.Hour)}
	for _, entity := range []any{&tool, &prompt, &resource, &group, &token, &pending} {
		require.NoError(t, db.Create(entity).Error)
		require.NoError(t, db.First(entity).Error)
	}

	response := patchDashboardServer(t, s, original.Name, `{"description":"updated","session_mode":"stateless","headers":{"x-remove":null,"x-new":"new-header"}}`)
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	var updated model.McpServer
	require.NoError(t, db.First(&updated, original.ID).Error)
	require.Equal(t, original.ID, updated.ID)
	require.Equal(t, original.Name, updated.Name)
	require.Equal(t, original.Transport, updated.Transport)
	require.True(t, original.CreatedAt.Equal(updated.CreatedAt))
	require.False(t, updated.Enabled)
	require.Equal(t, "updated", updated.Description)
	require.Equal(t, types.SessionModeStateless, updated.SessionMode)
	conf, err := updated.GetStreamableHTTPConfig()
	require.NoError(t, err)
	require.Equal(t, "https://example.invalid/mcp?token=query-secret", conf.URL)
	require.Equal(t, "saved-token", conf.BearerToken)
	require.Equal(t, map[string]string{"Authorization": "Bearer saved-auth", "X-Keep": "saved-header", "X-New": "new-header"}, conf.Headers)

	for _, entity := range []any{&tool, &prompt, &resource, &group, &token, &pending} {
		before := reflect.ValueOf(entity).Elem().Interface()
		require.NoError(t, db.First(entity).Error)
		require.Equal(t, before, reflect.ValueOf(entity).Elem().Interface())
	}
	for _, secret := range []string{"saved-token", "saved-auth", "saved-header", "new-header", "query-secret", "oauth-access-secret", "oauth-refresh-secret", "oauth-client-secret", `"config"`, `"headers"`} {
		require.NotContains(t, response.Body.String(), secret)
	}

	response = patchDashboardServer(t, s, original.Name, `{"bearer_token":"","headers":{"authorization":null,"x-keep":""}}`)
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	require.NoError(t, db.First(&updated, original.ID).Error)
	conf, err = updated.GetStreamableHTTPConfig()
	require.NoError(t, err)
	require.Empty(t, conf.BearerToken)
	require.Equal(t, map[string]string{"X-Keep": "", "X-New": "new-header"}, conf.Headers)
}

func TestDashboardUpdateStdioMergesEnvironmentAndClearsArgs(t *testing.T) {
	s, db := setupDashboardUpdateServer(t, model.ModeDev)
	original, err := model.NewStdioServer("local-editable", "old", "node", []string{"", "  padded  ", "secret-arg"}, map[string]string{"KEEP": "secret-env", "REMOVE": "old", "CHANGE": "old"}, types.SessionModeStateful)
	require.NoError(t, err)
	require.NoError(t, db.Create(original).Error)

	response := patchDashboardServer(t, s, original.Name, `{"description":"updated","env":{"REMOVE":null,"CHANGE":"new","EMPTY":""}}`)
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	var updated model.McpServer
	require.NoError(t, db.First(&updated, original.ID).Error)
	conf, err := updated.GetStdioConfig()
	require.NoError(t, err)
	require.Equal(t, "node", conf.Command)
	require.Equal(t, []string{"", "  padded  ", "secret-arg"}, conf.Args)
	require.Equal(t, map[string]string{"KEEP": "secret-env", "CHANGE": "new", "EMPTY": ""}, conf.Env)
	require.NotContains(t, response.Body.String(), "secret-env")
	require.NotContains(t, response.Body.String(), "secret-arg")

	response = patchDashboardServer(t, s, original.Name, `{"command":"python","args":[]}`)
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	require.NoError(t, db.First(&updated, original.ID).Error)
	conf, err = updated.GetStdioConfig()
	require.NoError(t, err)
	require.Equal(t, "python", conf.Command)
	require.Empty(t, conf.Args)
	require.Equal(t, "secret-env", conf.Env["KEEP"])
}

func TestDashboardUpdateSSEPreservesCredentialsAndRejectsHeaders(t *testing.T) {
	s, db := setupDashboardUpdateServer(t, model.ModeDev)
	original, err := model.NewSSEServer("sse-editable", "old", "https://example.invalid/sse?key=sse-query-secret", "sse-token-secret", types.SessionModeStateful)
	require.NoError(t, err)
	require.NoError(t, db.Create(original).Error)

	response := patchDashboardServer(t, s, original.Name, `{"description":"updated","session_mode":"stateless"}`)
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	var updated model.McpServer
	require.NoError(t, db.First(&updated, original.ID).Error)
	conf, err := updated.GetSSEConfig()
	require.NoError(t, err)
	require.Equal(t, "https://example.invalid/sse?key=sse-query-secret", conf.URL)
	require.Equal(t, "sse-token-secret", conf.BearerToken)
	require.Equal(t, "updated", updated.Description)
	require.Equal(t, types.SessionModeStateless, updated.SessionMode)
	require.NotContains(t, response.Body.String(), "sse-token-secret")
	require.NotContains(t, response.Body.String(), "sse-query-secret")

	response = patchDashboardServer(t, s, original.Name, `{"bearer_token":""}`)
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	require.NoError(t, db.First(&updated, original.ID).Error)
	conf, err = updated.GetSSEConfig()
	require.NoError(t, err)
	require.Empty(t, conf.BearerToken)
	require.Equal(t, "https://example.invalid/sse?key=sse-query-secret", conf.URL)

	response = patchDashboardServer(t, s, original.Name, `{"description":"must not persist","headers":{}}`)
	require.Equal(t, http.StatusBadRequest, response.Code, response.Body.String())
	var after model.McpServer
	require.NoError(t, db.First(&after, original.ID).Error)
	require.Equal(t, updated, after)
}

func TestDashboardUpdateServerRejectsInvalidPatchWithoutMutation(t *testing.T) {
	s, db := setupDashboardUpdateServer(t, model.ModeDev)
	original := createDashboardUpdateHTTPServer(t, db)
	// Compare reloaded snapshots so timestamp location/precision is consistent.
	require.NoError(t, db.First(original, original.ID).Error)
	cases := []struct{ name, body string }{
		{"unknown field", `{"surprise":true}`},
		{"rename", `{"name":"renamed"}`},
		{"transport", `{"transport":"stdio"}`},
		{"invalid url", `{"description":"must not persist","url":"file:///tmp/test"}`},
		{"invalid session mode", `{"description":"must not persist","session_mode":"invalid"}`},
		{"stdio field", `{"command":"node"}`},
		{"wrong header value", `{"headers":{"X-Token":1}}`},
		{"invalid json", `{"description":`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			response := patchDashboardServer(t, s, original.Name, tc.body)
			require.Equal(t, http.StatusBadRequest, response.Code, response.Body.String())
			var after model.McpServer
			require.NoError(t, db.First(&after, original.ID).Error)
			require.Equal(t, *original, after)
		})
	}
	response := patchDashboardServer(t, s, "missing", `{"description":"not found"}`)
	require.Equal(t, http.StatusNotFound, response.Code, response.Body.String())

	const callback = "test:reject-dashboard-update"
	require.NoError(t, db.Callback().Update().Before("gorm:update").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table == "mcp_servers" {
			tx.AddError(errors.New("injected update failure"))
		}
	}))
	response = patchDashboardServer(t, s, original.Name, `{"description":"must not persist","bearer_token":"replacement"}`)
	require.NoError(t, db.Callback().Update().Remove(callback))
	require.Equal(t, http.StatusInternalServerError, response.Code, response.Body.String())
	var after model.McpServer
	require.NoError(t, db.First(&after, original.ID).Error)
	require.Equal(t, *original, after)
}

func TestDashboardUpdateServerHiddenInEnterpriseMode(t *testing.T) {
	s, db := setupDashboardUpdateServer(t, model.ModeEnterprise)
	original := createDashboardUpdateHTTPServer(t, db)
	require.NoError(t, db.First(original, original.ID).Error)
	response := patchDashboardServer(t, s, original.Name, `{"description":"must not persist"}`)
	require.Equal(t, http.StatusNotFound, response.Code)
	var after model.McpServer
	require.NoError(t, db.First(&after, original.ID).Error)
	require.Equal(t, *original, after)
}
