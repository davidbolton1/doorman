import os
from typing import Annotated

from arcade_mcp_server import MCPApp
from arcade_mcp_server.resource_server import AuthorizationServerEntry, ResourceServerAuth

url = os.environ["DOORMAN_AUDIENCE"]
issuer = os.environ["DOORMAN_ISSUER"]
auth = ResourceServerAuth(
    canonical_url=url,
    authorization_servers=[
        AuthorizationServerEntry(
            authorization_server_url=issuer,
            issuer=issuer,
            jwks_uri=os.environ["DOORMAN_JWKS_URI"],
        )
    ],
    scopes_supported=["mcp"],
)
app = MCPApp(name="doorman_check", version="1.0.0", auth=auth)


@app.tool
def ping() -> Annotated[str, "pong"]:
    """Say pong."""
    return "pong"


if __name__ == "__main__":
    app.run(transport="http", host="127.0.0.1", port=8000)
