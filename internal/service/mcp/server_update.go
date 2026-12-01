package mcp

import (
	"context"
	"fmt"
	"net/http"
	"strings"

	"github.com/mcpjungle/mcpjungle/internal/model"
	"github.com/mcpjungle/mcpjungle/pkg/apierrors"
	"github.com/mcpjungle/mcpjungle/pkg/types"
)

// UpdateDashboardServer saves connection settings in place without rediscovery.
func (m *MCPService) UpdateDashboardServer(ctx context.Context, name string, input *types.UpdateServerInput) (*model.McpServer, error) {
	if input == nil {
		return nil, fmt.Errorf("server update is required: %w", apierrors.ErrInvalidInput)
	}
	m.serverConfigMu.Lock()
	defer m.serverConfigMu.Unlock()

	original, err := m.GetMcpServer(name)
	if err != nil {
		return nil, err
	}
	description := original.Description
	if input.Description != nil {
		description = *input.Description
	}
	sessionMode := original.SessionMode
	if input.SessionMode != nil {
		sessionMode, err = types.ValidateSessionMode(*input.SessionMode)
		if err != nil {
			return nil, fmt.Errorf("invalid session mode: %w", apierrors.ErrInvalidInput)
		}
	}

	var updated *model.McpServer
	switch original.Transport {
	case types.TransportStdio:
		if input.URL != nil || input.BearerToken != nil || input.Headers != nil {
			return nil, fmt.Errorf("URL, bearer token and headers do not apply to stdio: %w", apierrors.ErrInvalidInput)
		}
		conf, configErr := original.GetStdioConfig()
		if configErr != nil {
			return nil, fmt.Errorf("invalid stored stdio configuration: %w", configErr)
		}
		if input.Command != nil {
			conf.Command = *input.Command
		}
		if strings.TrimSpace(conf.Command) == "" {
			return nil, fmt.Errorf("command is required: %w", apierrors.ErrInvalidInput)
		}
		if input.Args != nil {
			conf.Args = append([]string{}, (*input.Args)...)
		}
		conf.Env = patchServerConfigMap(conf.Env, input.Env, false)
		updated, err = model.NewStdioServer(name, description, conf.Command, conf.Args, conf.Env, sessionMode)
	case types.TransportStreamableHTTP:
		if input.Command != nil || input.Args != nil || input.Env != nil {
			return nil, fmt.Errorf("command, args and env only apply to stdio: %w", apierrors.ErrInvalidInput)
		}
		conf, configErr := original.GetStreamableHTTPConfig()
		if configErr != nil {
			return nil, fmt.Errorf("invalid stored HTTP configuration: %w", configErr)
		}
		if input.URL != nil {
			conf.URL = *input.URL
		}
		if err := validateURL(conf.URL); err != nil {
			return nil, fmt.Errorf("URL must be a valid http or https URL: %w", apierrors.ErrInvalidInput)
		}
		if input.BearerToken != nil {
			conf.BearerToken = *input.BearerToken
		}
		conf.Headers = patchServerConfigMap(conf.Headers, input.Headers, true)
		updated, err = model.NewStreamableHTTPServer(name, description, conf.URL, conf.BearerToken, conf.Headers, sessionMode)
	case types.TransportSSE:
		if input.Command != nil || input.Args != nil || input.Env != nil || input.Headers != nil {
			return nil, fmt.Errorf("command, args, env and headers do not apply to SSE: %w", apierrors.ErrInvalidInput)
		}
		conf, configErr := original.GetSSEConfig()
		if configErr != nil {
			return nil, fmt.Errorf("invalid stored SSE configuration: %w", configErr)
		}
		if input.URL != nil {
			conf.URL = *input.URL
		}
		if err := validateURL(conf.URL); err != nil {
			return nil, fmt.Errorf("URL must be a valid http or https URL: %w", apierrors.ErrInvalidInput)
		}
		if input.BearerToken != nil {
			conf.BearerToken = *input.BearerToken
		}
		updated, err = model.NewSSEServer(name, description, conf.URL, conf.BearerToken, sessionMode)
	default:
		return nil, fmt.Errorf("unsupported transport: %w", apierrors.ErrInvalidInput)
	}
	if err != nil {
		return nil, fmt.Errorf("invalid server configuration: %w", apierrors.ErrInvalidInput)
	}
	result := m.db.WithContext(ctx).Model(original).Updates(map[string]any{
		"config":       updated.Config,
		"description":  updated.Description,
		"session_mode": updated.SessionMode,
	})
	if result.Error != nil {
		return nil, fmt.Errorf("failed to save server configuration: %w", result.Error)
	}
	if result.RowsAffected == 0 {
		return nil, fmt.Errorf("MCP server not found: %w", apierrors.ErrNotFound)
	}
	original.Config = updated.Config
	original.Description = updated.Description
	original.SessionMode = updated.SessionMode
	m.sessionManager.CloseSession(name)
	return original, nil
}

func patchServerConfigMap(saved map[string]string, patch map[string]*string, headers bool) map[string]string {
	if len(patch) == 0 {
		return saved
	}
	result := make(map[string]string, len(saved)+len(patch))
	for key, value := range saved {
		result[key] = value
	}
	// Remove all case-insensitive keys first, so map iteration cannot delete a new value.
	if headers {
		for key := range patch {
			for existing := range result {
				if strings.EqualFold(existing, key) {
					delete(result, existing)
				}
			}
		}
	}
	for key, value := range patch {
		if value == nil {
			if headers {
				continue
			}
			delete(result, key)
			continue
		}
		if headers {
			key = http.CanonicalHeaderKey(key)
		}
		result[key] = *value
	}
	return result
}
