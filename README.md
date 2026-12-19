<p align="center">
  <a href="https://infill.build"><img src="apps/site/src/assets/logo.svg" width="56" alt="Infill logo"></a>
</p>

<h1 align="center">Infill</h1>

<p align="center">An agent-driven CAD workbench for 3D printing.</p>

<p align="center">
  <a href="https://infill.build">infill.build</a> ·
  <a href="https://infill.build/docs">Docs</a> ·
  <a href="https://infill.build/docs/quickstart">Quickstart</a> ·
  <a href="https://infill.build/docs/connect-your-agent">Connect your agent</a>
</p>

<p align="center">
  <a href="https://infill.build"><img src="apps/site/src/assets/hero-poster.webp" width="560" alt="A phone stand modeled in Infill, drawn as a wireframe"></a>
</p>

You describe the part you need. Your AI agent writes it as a parametric model through Infill's tools, and Infill builds it, checks it for printing and shows it in your browser. You look at the result, point at what should change, and send it to your slicer when it's right.

Infill works with the agent you already use: Claude, ChatGPT, Codex, Cursor, VS Code, Gemini CLI and any other that connects to an MCP server.

## Get started

1. Sign in at [infill.build](https://infill.build).
2. Connect your agent. For Claude Code:

    ```bash
    claude mcp add --transport http infill https://infill.build/mcp
    ```

    For any other agent, add `https://infill.build/mcp` as a remote MCP server. [Connect your agent](https://infill.build/docs/connect-your-agent) has the steps for each one.

3. Ask for a part, for example _"Design a wall bracket for a 32 mm pipe with two M3 screws."_ Your agent gives you a link to the project. Open it to watch the model build.

The [quickstart](https://infill.build/docs/quickstart) walks through a first part from start to print.

## What Infill does

- **Checks every build for printing.** Each part is checked the way it will lie on the plate: whether it fits your printer, where it needs supports, and how thin its thinnest wall is. Your agent reads the same report and fixes what it finds.
- **Lets you point instead of describe.** Click a face, an edge or a hole, copy its link and paste it into your chat with "make this 2 mm thicker". The agent gets exactly what you selected.
- **Gives you sliders for the numbers that matter.** The agent exposes dimensions as parameters. Drag one to preview the change, release to keep it.
- **Handles designs with several parts.** Lids, hinges, press fits and screws are modeled as joints and checked with the clearances of your printer and material. Parts are laid out on print plates for you.
- **Keeps what must stay true.** Tell your agent "at most 120 mm wide, holes 60 mm apart" and Infill checks it on every build from then on.
- **Saves every build as a version.** Compare any two, flipping between before and after or as an overlay, and go back when a change made things worse.
- **Exports for your slicer.** 3MF or STL per plate, STEP for other CAD tools, or open a plate in Bambu Studio directly.
- **Leaves you with code you own.** A model is a plain Python script written with [build123d](https://github.com/gumyr/build123d). You can read it, edit it in the browser and take it anywhere.

```python
from build123d import *
import infill

wall = infill.param("wall", 2.4, unit="mm", min=1.2, max=6)
on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

def model():
    tray = Box(40, 30, 10, align=on_plate) - Pos(0, 0, wall) * Box(40 - 2 * wall, 30 - 2 * wall, 10, align=on_plate)
    lid = Pos(0, 0, 10) * Box(40, 30, 2, align=on_plate)
    tray, lid = infill.Part("Tray", tray), infill.Part("Lid", lid, print_down="+Z")   # the lid prints upside down
    return infill.Assembly("Tray with lid", [tray, lid], joints=[infill.Joint(lid, tray, "rest")])
```

## How it works

Your agent talks to Infill over MCP. It edits the model's code, asks for a build, and gets back a report and a render of the result. The browser shows the same build as it happens.

- **Model code runs in a sandbox.** Each project has its own worker with no network access and no files but its own. The server never runs model code.
- **The agent sees what you see.** Its renders come from the same 3D scene as your viewport.
- **Your projects are private.** Only you can open them, in the browser or through an agent, and only you can delete them.

[Why Infill works this way](https://infill.build/docs/why-infill-works-this-way) explains the thinking, and [docs/architecture.md](docs/architecture.md) the components.

## Docs

- [infill.build/docs](https://infill.build/docs): how to use Infill
- [docs/architecture.md](docs/architecture.md): how it's built, and what's planned
- [docs/checks.md](docs/checks.md): design checks in detail
- [docs/development.md](docs/development.md): running Infill from a checkout to work on it

## Open source

This repository is the code that runs [infill.build](https://infill.build). It's open so you can see how your designs are handled, report and fix what's wrong, and build on it under the license below. infill.build is where Infill is meant to be used, and it's the only installation we support.

## Contributing

Bug reports, ideas and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) says how to report a problem, what to run before a pull request, and how the CLA works. Report security problems privately, as [SECURITY.md](SECURITY.md) describes.

## License

Infill is licensed under the [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`). If you run a modified version as a service, you have to offer its source code to the people who use it.

The helper library that model scripts import ([`worker/src/infill`](worker/src/infill)) is under the [MIT license](worker/src/infill/LICENSE), so the models you write with it are yours to license however you like.

Outside contributions need a signed [Contributor License Agreement](CLA.md). A bot asks you on your first pull request, and you sign by replying with one sentence. You keep the copyright to your work, and whatever we distribute of it stays available as open source.
