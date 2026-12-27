# Contributing to Infill

Thanks for helping. Infill is the app that runs at [infill.build](https://infill.build), developed in the open; this page says how to report problems and how to get a change in.

## Reporting a problem or suggesting something

- **A bug or an idea:** open an [issue](https://github.com/infillbuild/infill/issues). For a bug, say what you did, what you expected and what happened. If a model is involved, its `model.py` and the build output help most.
- **A security problem:** don't open an issue. See [SECURITY.md](SECURITY.md).
- **A question about using Infill:** the [docs](https://infill.build/docs) may answer it; otherwise an issue is fine.

## Changing the code

For anything larger than a fix, open an issue first and say what you have in mind, so nobody builds something that won't be merged.

1. Set up as [docs/development.md](docs/development.md) describes: `npm install`, then `npm run dev`. A local server needs no account and no outside services.
2. Make the change on a branch of your fork. Keep a pull request to one thing.
3. Run what CI runs:

    ```bash
    npm run typecheck
    npm run lint
    npm run format:check   # npm run format fixes it
    npm run build
    ```

    And, for what you touched:

    | Changed                             | Run                                         |
    | ----------------------------------- | ------------------------------------------- |
    | Server, MCP tools, the worker       | `npm run smoke` against your running server |
    | The web app                         | `npm run ui-smoke http://localhost:7777`    |
    | Accounts, ownership, limits, emails | `npm run owners`                            |
    | The `docs` tool or the model API    | `npm run check-docs`                        |
    | Worker sandboxes                    | `npm run isolation`                         |

    A change to what the server stores, a table or the JSON in one, has to leave the version before it working, so that a deploy can be rolled back: add first, and remove in a later deploy. [docs/architecture.md](docs/architecture.md#app-server-typescript--node) (Store, Rolling back) has the steps, and `npm run owners -- --previous origin/main` checks it once your branch is on the latest main.

4. Open the pull request. Say what changes for the people who use Infill and why, then how you tested it. Update the README, [docs/](docs) and the user docs in `apps/site/src/docs/content` when what they describe changes.

Where things are is in [docs/development.md](docs/development.md#repository-layout); how they fit together is in [docs/architecture.md](docs/architecture.md).

## The CLA

Your first pull request gets a comment from a bot that asks you to sign the [Contributor License Agreement](CLA.md). You sign by replying with one sentence, once. You keep the copyright to your work; the agreement gives us a license to it, so Infill can stay under the AGPL and also be offered under other terms.

## License

Infill is under the [AGPL-3.0](LICENSE); the helper library that model scripts import (`worker/src/infill`) is under the [MIT license](worker/src/infill/LICENSE). Your contribution is licensed the same way as the part it changes.
