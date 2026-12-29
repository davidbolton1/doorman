import os

from fastmcp import FastMCP
from fastmcp.server.auth import RemoteAuthProvider
from fastmcp.server.auth.providers.jwt import JWTVerifier

issuer = os.environ["DOORMAN_ISSUER"]
verifier = JWTVerifier(
    jwks_uri=os.environ["DOORMAN_JWKS_URI"],
    issuer=issuer,
    audience=os.environ["DOORMAN_AUDIENCE"],
    algorithm="RS256",
)
auth = RemoteAuthProvider(
    token_verifier=verifier,
    authorization_servers=[issuer],
    base_url="http://127.0.0.1:8000",
    required_scopes=["tools:read"],
    scopes_supported=["tools:read"],
    challenge_scopes=["tools:read"],
)
mcp = FastMCP("doorman-check", auth=auth)


@mcp.tool
def ping() -> str:
    return "pong"


if __name__ == "__main__":
    mcp.run(transport="http", host="127.0.0.1", port=8000, path="/mcp")
