# Contributing

The best thing you can send is a server Doorman gets wrong. False alarms go to the front of the line because nobody runs a scanner twice after it cries wolf. If it went the other way and called a broken server safe, that's a security problem so use [SECURITY.md](SECURITY.md).

The easiest thing to send is a recipe: one small server for a framework that isn't in [`recipes/`](recipes) yet. That folder's README has the steps.

## Setup

There's nothing to install. Clone it, run `npm test` and you're going.

CodeQL looks over every push too. If it flags something in your change, fix it or say in the pull request why it's a false alarm.

`npm run test:sdks` runs real servers on the real MCP SDKs. That one needs `npm install --prefix integration` and `pip install -r integration/requirements.txt`.

## Adding or changing a check

1. Describe it in `src/catalog.js` with its level and a link to the exact spec section. If there's no MUST or SHOULD behind it, it probably isn't a check.
2. Write the probe in `src/scan.js`.
3. Add a server that's broken in exactly that way. Lab checks go in `mocks/lab-server.js` and the rest go in `mocks/servers.js`.
4. Say which checks it should trip in the matching test. The tests compare the full list, so a check that also fires on some other server fails the build.
5. Add a row to `docs/checks.md`. A test will remind you if you forget.

## Two rules worth keeping

**Never call a door locked without proof.** A rejection only counts if a good token got in. No answer at all isn't a rejection.

**No dependencies.** People run this with `npx` in the same environment as their tokens so the less code they have to trust the better.

## A first contribution without writing a check

Try the [CI walkthrough](docs/ci.md) in a project you maintain or review a [recipe](recipes/) against the version you use. A correction to one confusing step is useful. For report accessibility, tell me which browser and assistive technology you used and what you expected to hear.

Before opening a pull request, check the [roadmap](ROADMAP.md) and existing issues for overlap. Describe the problem, the change and how you verified it. Include exact versions for recipe changes, use a local example and remove credentials, private addresses and report contents. For a docs-only change, checking the steps and links is enough.

If your team already uses Doorman and wants to share how, see [Projects using Doorman](docs/adoption.md).
