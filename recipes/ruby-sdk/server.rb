require "mcp"
require "rackup"

metadata = MCP::Server::OAuth::ProtectedResourceMetadata.new(
  resource: ENV.fetch("DOORMAN_AUDIENCE"),
  authorization_servers: [ENV.fetch("DOORMAN_ISSUER")],
  scopes_supported: ["tools:read"],
)

# The issuer and audience it checks both come from the metadata above.
verifier = MCP::Server::OAuth::JWTVerifier.new(
  resource_metadata: metadata,
  jwks_uri: ENV.fetch("DOORMAN_JWKS_URI"),
)

server = MCP::Server.new(name: "doorman-check")
server.define_tool(name: "ping") do
  MCP::Tool::Response.new([{ type: "text", text: "pong" }])
end

transport = MCP::Server::Transports::StreamableHTTPTransport.new(
  server,
  token_verifier: verifier,
  required_scopes: ["tools:read"],
  resource_metadata: metadata,
)

app = Rack::Builder.new do
  use MCP::Server::OAuth::ProtectedResourceMetadataMiddleware, metadata
  map("/mcp") { run transport }
end

Rackup::Handler.get("webrick").run(app, Host: "127.0.0.1", Port: 9292)
