package mcp

import (
	"context"
	"testing"

	"github.com/mark3labs/mcp-go/client"
	"github.com/mark3labs/mcp-go/server"
	"github.com/mcpjungle/mcpjungle/internal/model"
	"github.com/mcpjungle/mcpjungle/internal/telemetry"
	"github.com/mcpjungle/mcpjungle/pkg/testhelpers"
	"github.com/mcpjungle/mcpjungle/pkg/types"
)

func TestUpdateDashboardServerPreservesRegistryAndSecrets(t *testing.T) {
	setup := testhelpers.SetupTestDB(t)
	t.Cleanup(setup.Cleanup)
	registered, err := model.NewStreamableHTTPServer("remote", "old description", "https://example.com/mcp?token=keep", "old-secret", map[string]string{"Authorization": "Bearer header-secret", "X-Existing": "keep"}, types.SessionModeStateful)
	testhelpers.AssertNoError(t, err)
	registered.Enabled = false
	testhelpers.AssertNoError(t, setup.DB.Create(registered).Error)
	testhelpers.AssertNoError(t, setup.DB.Model(registered).Update("enabled", false).Error)
	testhelpers.AssertNoError(t, setup.DB.Create(&model.Tool{Name: "remote__tool", ServerID: registered.ID, Enabled: true, InputSchema: []byte("{}")}).Error)
	group := &model.ToolGroup{Name: "group", IncludedTools: []byte("[\"remote__tool\"]")}
	testhelpers.AssertNoError(t, setup.DB.Create(group).Error)
	token := &model.UpstreamOAuthToken{ServerName: "remote", Transport: registered.Transport, AccessToken: "oauth-access-secret", RefreshToken: "oauth-refresh-secret"}
	testhelpers.AssertNoError(t, setup.DB.Create(token).Error)
	mcpService, err := NewMCPService(&ServiceConfig{DB: setup.DB, McpProxyServer: server.NewMCPServer("test", "1"), SseMcpProxyServer: server.NewMCPServer("test-sse", "1"), Metrics: telemetry.NewNoopCustomMetrics()})
	testhelpers.AssertNoError(t, err)
	t.Cleanup(mcpService.Shutdown)
	mcpService.sessionManager.sessions["remote"] = &ManagedSession{ServerName: "remote"}
	description := "updated"
	newHeader := "Bearer new-header"
	updated, err := mcpService.UpdateDashboardServer(context.Background(), "remote", &types.UpdateServerInput{Description: &description, Headers: map[string]*string{"authorization": &newHeader, "X-Existing": nil}})
	testhelpers.AssertNoError(t, err)
	if mcpService.sessionManager.HasSession("remote") {
		t.Fatal("expected stateful session closed")
	}
	if updated.ID != registered.ID || updated.Enabled {
		t.Fatalf("ID/enabled changed: %+v", updated)
	}
	conf, err := updated.GetStreamableHTTPConfig()
	testhelpers.AssertNoError(t, err)
	if conf.URL != "https://example.com/mcp?token=keep" || conf.BearerToken != "old-secret" {
		t.Fatalf("omitted URL/token changed: %+v", conf)
	}
	if len(conf.Headers) != 1 || conf.Headers["Authorization"] != "Bearer new-header" {
		t.Fatalf("unexpected headers: %#v", conf.Headers)
	}
	var storedToken model.UpstreamOAuthToken
	testhelpers.AssertNoError(t, setup.DB.Where("server_name = ?", "remote").First(&storedToken).Error)
	if storedToken.AccessToken != "oauth-access-secret" || storedToken.RefreshToken != "oauth-refresh-secret" {
		t.Fatal("OAuth credentials changed")
	}
	var storedGroup model.ToolGroup
	testhelpers.AssertNoError(t, setup.DB.First(&storedGroup, group.ID).Error)
	if string(storedGroup.IncludedTools) != "[\"remote__tool\"]" {
		t.Fatalf("group membership changed: %s", storedGroup.IncludedTools)
	}
	var storedTool model.Tool
	testhelpers.AssertNoError(t, setup.DB.Where("name = ?", "remote__tool").First(&storedTool).Error)
	if storedTool.ID == 0 {
		t.Fatal("discovered tool was removed")
	}
}

func TestUpdateDashboardStdioPatchAndFailedUpdatePreserveConfig(t *testing.T) {
	setup := testhelpers.SetupTestDB(t)
	t.Cleanup(setup.Cleanup)
	registered, err := model.NewStdioServer("stdio", "old", "node", []string{"old"}, map[string]string{"KEEP": "yes", "REMOVE": "yes"}, types.SessionModeStateless)
	testhelpers.AssertNoError(t, err)
	testhelpers.AssertNoError(t, setup.DB.Create(registered).Error)
	mcpService, err := NewMCPService(&ServiceConfig{DB: setup.DB, McpProxyServer: server.NewMCPServer("test", "1"), SseMcpProxyServer: server.NewMCPServer("test-sse", "1"), Metrics: telemetry.NewNoopCustomMetrics()})
	testhelpers.AssertNoError(t, err)
	t.Cleanup(mcpService.Shutdown)
	emptyArgs, empty := []string{}, ""
	_, err = mcpService.UpdateDashboardServer(context.Background(), "stdio", &types.UpdateServerInput{Args: &emptyArgs, Env: map[string]*string{"KEEP": &empty, "REMOVE": nil, "NEW": &empty}})
	testhelpers.AssertNoError(t, err)
	current, err := mcpService.GetMcpServer("stdio")
	testhelpers.AssertNoError(t, err)
	conf, err := current.GetStdioConfig()
	testhelpers.AssertNoError(t, err)
	if len(conf.Args) != 0 || conf.Env["KEEP"] != "" || conf.Env["NEW"] != "" {
		t.Fatalf("patch did not apply: %+v", conf)
	}
	if _, ok := conf.Env["REMOVE"]; ok {
		t.Fatalf("removed env key remains: %#v", conf.Env)
	}
	before := append([]byte(nil), current.Config...)
	emptyCommand := "  "
	_, err = mcpService.UpdateDashboardServer(context.Background(), "stdio", &types.UpdateServerInput{Command: &emptyCommand})
	if err == nil {
		t.Fatal("expected empty command validation error")
	}
	current, err = mcpService.GetMcpServer("stdio")
	testhelpers.AssertNoError(t, err)
	if string(current.Config) != string(before) {
		t.Fatalf("failed update changed stored config: %s", current.Config)
	}
}

func TestPatchServerConfigMapHeaderCaseReplacement(t *testing.T) {
	value := "new"
	got := patchServerConfigMap(map[string]string{"Authorization": "old"}, map[string]*string{"authorization": &value, "Authorization": nil}, true)
	if len(got) != 1 || got["Authorization"] != "new" {
		t.Fatalf("header patch was order-dependent: %#v", got)
	}
}

func TestGetSessionReloadsConfigurationAfterDashboardUpdate(t *testing.T) {
	setup := testhelpers.SetupTestDB(t)
	t.Cleanup(setup.Cleanup)
	original, err := model.NewStreamableHTTPServer("remote", "old", "https://old.invalid/mcp", "", nil, types.SessionModeStateful)
	testhelpers.AssertNoError(t, err)
	testhelpers.AssertNoError(t, setup.DB.Create(original).Error)
	mcpService, err := NewMCPService(&ServiceConfig{DB: setup.DB, McpProxyServer: server.NewMCPServer("test", "1"), SseMcpProxyServer: server.NewMCPServer("test-sse", "1"), Metrics: telemetry.NewNoopCustomMetrics()})
	testhelpers.AssertNoError(t, err)
	t.Cleanup(mcpService.Shutdown)
	newURL := "https://new.invalid/mcp"
	_, err = mcpService.UpdateDashboardServer(context.Background(), "remote", &types.UpdateServerInput{URL: &newURL})
	testhelpers.AssertNoError(t, err)
	createdURL := ""
	mcpService.sessionManager.createSessionFunc = func(_ context.Context, current *model.McpServer, _ int) (*client.Client, error) {
		conf, configErr := current.GetStreamableHTTPConfig()
		if configErr != nil {
			return nil, configErr
		}
		createdURL = conf.URL
		return nil, nil
	}
	_, err = mcpService.getSession(context.Background(), original)
	testhelpers.AssertNoError(t, err)
	if createdURL != newURL {
		t.Fatalf("stale server snapshot recreated old connection: %q", createdURL)
	}
}
