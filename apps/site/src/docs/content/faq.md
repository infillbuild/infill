---
title: FAQ
description: Answers to common questions about Infill: what it is, whether you need CAD skills, which agents and printers work, what it costs, who owns the designs, and how it differs from text-to-3D tools.
updated: 2026-12-21
faq: true
---

Short answers to the questions people ask most. Each links to the page with the details.

## What is Infill?

Infill lets you design your own 3D prints by describing them. You say what you want, an AI agent builds the design as exact, adjustable CAD, and Infill checks that it prints and fits and shows every version in your browser. See the [Introduction](/docs).

## Which AI agent do I need?

Any that supports remote MCP servers: Claude, ChatGPT, Codex, Claude Code, Cursor, VS Code with GitHub Copilot, Gemini CLI and others. Use the one you already have. See [Connect your agent](/docs/connect-your-agent).

## Do I need to know CAD?

No. You describe the part in words, point at faces to say what to change, and drag sliders for dimensions. The model is real CAD code underneath, which you can open if you want but never have to.

## Do I need my own AI agent?

Yes. Infill works through the agent you already use, such as Claude, ChatGPT, Codex or Cursor. Its usage is billed by its provider. See [Connect your agent](/docs/connect-your-agent).

## Does it work in a chat app, or only in coding tools?

Both. Claude and ChatGPT can add Infill as a custom connector, and so can any other chat app that supports remote MCP servers. Command-line agents and editors such as Claude Code, Codex, Cursor and Gemini CLI work the same way.

## Which printers does Infill support?

Printer profiles cover the Bambu Lab A1 mini, A1, P1S / P1P, X1 Carbon and H2D. Exports are standard 3MF, STL and STEP files that work in any slicer, so you can print on other machines; the automatic checks just won't know your exact printer. See [Supported printers and agents](/docs/supported-printers-and-agents).

## How much does Infill cost?

Infill is free during early access, with no payment details needed. It will become a paid product later; pricing isn't decided, and you won't be charged without agreeing first. See [Pricing and limits](/docs/pricing-and-limits).

## Are there usage limits?

Yes: 25 projects, 1 GB of saved versions, 30 builds in any 10 minutes, and 2 projects building at once. You can ask for higher limits from your account page.

## How is Infill different from text-to-3D generators and Blender?

Those produce a mesh: a surface of triangles shaped until it looks right. Infill produces exact CAD: dimensions are what you asked for, parts fit each other with the right gaps, and you can change one number without starting over. That suits parts that have to work. For organic shapes such as figurines, a mesh tool is the better choice. See [Why Infill works this way](/docs/why-infill-works-this-way#real-cad-not-a-mesh).

## Why can't I edit the model directly?

By design, changes to the shape go through your agent, and the workbench is built for reviewing them: turning, measuring, comparing versions, reading the checks. You can still drag sliders, set rules the design must keep, and edit the code if you want to. See [Why Infill works this way](/docs/why-infill-works-this-way#your-agent-edits-you-review).

## Can my agent already write CAD code without Infill?

It can write the code, but it can't see or check the result. In Infill the agent builds the model, looks at renders of it, measures it, and reads print and fit checks, then fixes problems before you look.

## What can I make with it?

Mounts, brackets, clips, adapters, enclosures, organizers, multi-part mechanisms with hinges and sliding fits, and geometric models split to fit the plate. See [Describe a part](/docs/describing-parts) for example requests.

## Who owns the designs?

You do. Projects are private to your account until you share them with someone. See [Your designs and data](/docs/your-designs-and-data).

## Can I import an STL or STEP file?

Not yet. Infill models from a description, not from an existing file. To design around an existing object, describe it as a [reference part](/docs/reference-parts).

## Is Infill open source?

Yes, under the AGPL-3.0 license. You can run it on your own machine.

## How do I get help?

Check [Troubleshooting](/docs/troubleshooting), or email [hello@infill.build](mailto:hello@infill.build).
