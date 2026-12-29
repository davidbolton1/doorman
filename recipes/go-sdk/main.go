package main

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"

	"github.com/MicahParks/keyfunc/v3"
	"github.com/golang-jwt/jwt/v5"
	"github.com/modelcontextprotocol/go-sdk/auth"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/modelcontextprotocol/go-sdk/oauthex"
)

type claims struct {
	Scope string `json:"scope"`
	jwt.RegisteredClaims
}

func main() {
	issuer := os.Getenv("DOORMAN_ISSUER")
	audience := os.Getenv("DOORMAN_AUDIENCE")
	keys, err := keyfunc.NewDefault([]string{os.Getenv("DOORMAN_JWKS_URI")})
	if err != nil {
		log.Fatal(err)
	}

	// The SDK leaves the token itself to you, so the issuer and audience checks live here.
	verify := func(_ context.Context, token string, _ *http.Request) (*auth.TokenInfo, error) {
		var c claims
		_, err := jwt.ParseWithClaims(token, &c, keys.Keyfunc,
			jwt.WithValidMethods([]string{"RS256"}),
			jwt.WithIssuer(issuer),
			jwt.WithAudience(audience),
			jwt.WithExpirationRequired(),
		)
		if err != nil {
			return nil, fmt.Errorf("%w: token rejected", auth.ErrInvalidToken)
		}
		return &auth.TokenInfo{
			Scopes:     strings.Fields(c.Scope),
			Expiration: c.ExpiresAt.Time,
			UserID:     c.Subject,
		}, nil
	}

	server := mcp.NewServer(&mcp.Implementation{Name: "doorman-check", Version: "1.0.0"}, nil)
	mcp.AddTool(server, &mcp.Tool{Name: "ping"}, func(context.Context, *mcp.CallToolRequest, struct{}) (*mcp.CallToolResult, any, error) {
		return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: "pong"}}}, nil, nil
	})
	handler := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return server }, nil)

	const metadataPath = "/.well-known/oauth-protected-resource/mcp"
	scopes := []string{"tools:read"}
	protect := auth.RequireBearerToken(verify, &auth.RequireBearerTokenOptions{
		ResourceMetadataURL: "http://127.0.0.1:8090" + metadataPath,
		Scopes:              scopes,
	})
	http.Handle("/mcp", protect(handler))
	http.Handle(metadataPath, auth.ProtectedResourceMetadataHandler(&oauthex.ProtectedResourceMetadata{
		Resource:               audience,
		AuthorizationServers:   []string{issuer},
		ScopesSupported:        scopes,
		BearerMethodsSupported: []string{"header"},
	}))
	log.Fatal(http.ListenAndServe("127.0.0.1:8090", nil))
}
