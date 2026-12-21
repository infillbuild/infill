# The Infill plugin

Infill packaged as a plugin for the directory ChatGPT and Codex share: what the listing says, where the MCP server is and how to sign in to it, and the test cases OpenAI's reviewers run. It holds no code. The tools are the hosted server's, at `https://infill.build/mcp`.

| File              | What it holds                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------- |
| `plugin.json`     | Name and version, the listing text and links, starter prompts, the review cases, the release notes |
| `mcp.json`        | The server's address and its OAuth endpoints                                                       |
| `assets/icon.png` | The icon, drawn by `npm run icon -w @infill/site`                                                  |

The format is [Agent Plugins](https://agent-plugins.org), with OpenAI's settings under `extensions.com.openai`. OpenAI's [submission guide](https://developers.openai.com/apps-sdk/deploy/submission) has every field and its limit.

## Releasing a change

The listing and the review cases can't be edited in OpenAI's dashboard once they come from the package. To change them:

1. Edit the files here and raise `version` in `plugin.json`.
2. `npm run plugin:zip` writes `dist/infill-plugin.zip`.
3. Upload it to the existing plugin at [platform.openai.com/plugins](https://platform.openai.com/plugins).

Changes to the tools themselves need no upload: OpenAI scans the server daily, or at once with Rescan in the dashboard.

`npm run smoke` checks that every tool the review cases name still exists.

## Proving the domain

When the server is first connected, the dashboard shows a token and reads it back from `https://infill.build/.well-known/openai-apps-challenge`. Set `INFILL_OPENAI_APPS_CHALLENGE` to that token on the server and restart it. Leave it set: the path is how OpenAI keeps knowing the plugin and the server belong together.

## What stays out

The reviewers' test account goes into the dashboard's review details, never into this package. OpenAI rejects a ZIP that carries credentials.
