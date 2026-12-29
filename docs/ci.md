# Add Doorman to a pull request

Start with a server you maintain that can run locally without any production credentials. The [workflow](../examples/mcp-auth.yml) assumes a Node project with a lockfile, an `npm start` script and a test server on port 3000. It runs on a GitHub-hosted runner with read-only repository access.

## Before the first run

1. Copy [mcp-auth.yml](../examples/mcp-auth.yml) to `.github/workflows/mcp-auth.yml` and open a draft pull request in your own repo. Keep the workflow on `pull_request` when running code from forks.
2. Set the install step, start command and local URL to match your app. Include a build step if your start script expects compiled files. The action starts and stops the process.
3. Match the two environment variable names to your app. Leave the values in braces. If your verifier reads a key URL directly, add `JWKS_URL={jwks}` under `env` using your own variable name. The [framework recipes](../recipes/) show examples. Keep this configuration in the test job.
4. Open the first run, read the job summary and confirm the valid control was accepted. Make the job a required check only after you understand the result. Leave reports out of public artifacts since they can contain request details.

## Read the result

| What you see | What to do |
| --- | --- |
| The server never starts | Check the script, build step, port and URL against your local setup. |
| The valid control fails | Treat the run as inconclusive. Confirm the test issuer, keys and audience match your app. |
| A required check fails | Open its annotation and follow the reference in the [check catalog](checks.md). |
| The job passes | Read warnings and skipped checks too. The default gate covers MUST failures. Review tool permissions separately. |

A green badge reports the latest workflow result. It doesn't certify a deployment. Replace OWNER and REPO below and keep the file name in sync with the workflow.

```markdown
[![MCP authorization](https://github.com/OWNER/REPO/actions/workflows/mcp-auth.yml/badge.svg)](https://github.com/OWNER/REPO/actions/workflows/mcp-auth.yml)
```

## After you merge

When you upgrade your framework or Doorman, review the pinned version and read the first summary again. If a setup step changes, [send a recipe correction](../CONTRIBUTING.md). To list a public integration, add a link to your merged workflow in [Projects using Doorman](adoption.md) with the project maintainer's permission.
