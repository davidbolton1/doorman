# Roadmap

These are the next problems I'd like to solve. Pick one in [Issues](https://github.com/davidbolton1/doorman/issues) or open a short proposal before starting a larger change.

## Help a maintainer get a meaningful first run

- Check the [CI walkthrough](docs/ci.md) against a project with a separate build step. Document the smallest change needed to make it work.
- Make the difference between a failed check and an inconclusive setup clear in the HTML report, including for people using a screen reader.
- Keep each [recipe](recipes/) tied to the framework version someone actually ran. Record the runtime and date with the result.

## Keep it useful after the first release

- Verify example instructions when a framework changes its configuration. Note any differences in the recipe before updating its tested version.
- Keep workflow examples and action inputs in sync. The [CI example](examples/mcp-auth.yml) pins a specific revision so adopters can review updates.
- Collect [public integrations](docs/adoption.md) with maintainers' permission. Use their feedback to decide what needs better documentation.

If a result could expose a security issue, follow the [private reporting instructions](SECURITY.md) instead of posting it in an issue.
