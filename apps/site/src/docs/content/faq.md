---
title: FAQ
description: Answers to common questions about Infill: what it is, whether you need CAD skills, which agents and printers work, what it costs, who owns the designs, and how it differs from text-to-3D tools.
updated: 2026-12-17
faq: true
---

Short answers to the questions people ask most. Each links to the page with the details.

## What is Infill?

Infill lets you design your own 3D prints by describing them. You say what you want, an AI agent builds the design as exact, adjustable CAD, and Infill checks that it prints and fits and shows every version in your browser. See the [Introduction](/docs).

## What is an AI agent, and which one do I need?

An AI agent is an AI assistant that can use tools and carry out a task, not only answer questions. Infill needs one to do the designing. Claude, Claude Code, Codex, Cursor and others work; if you're new to this, the Claude app is the simplest. See [Connect your agent](/docs/connect-your-agent).

## What is MCP?

MCP (Model Context Protocol) is the standard that lets an AI agent use outside tools. Infill offers its tools to your agent through it. You only deal with it once, when you give your agent Infill's address during setup.

## Do I need to know CAD?

No. You describe the part in words, point at faces to say what to change, and drag sliders for dimensions. The model is real CAD code underneath, which you can open if you want but never have to.

## Do I need my own AI agent?

Yes, for now. Infill has no built-in agent yet, so you connect one from another company, such as Claude, Codex or Cursor. Many of them need a paid plan with that company. See [Connect your agent](/docs/connect-your-agent).

## Which agents work with Infill?

Any agent that supports remote MCP servers with OAuth sign-in. There are setup instructions for Claude Code, Codex, Cursor, VS Code with GitHub Copilot, Gemini CLI, OpenCode, Pi, and Claude on claude.ai and the desktop app.

## Which printers does Infill support?

Printer profiles cover the Bambu Lab A1 mini, A1, P1S / P1P, X1 Carbon and H2D. Exports are standard 3MF, STL and STEP files that work in any slicer, so you can print on other machines; the automatic checks just won't know your exact printer. See [Supported printers and agents](/docs/supported-printers-and-agents).

## How much does Infill cost?

Infill is free during early access, with no payment details needed. It will become a paid product later; pricing isn't decided, and you won't be charged without agreeing first. See [Pricing and limits](/docs/pricing-and-limits).

## Are there usage limits?

Yes: 25 projects, 1 GB of saved versions, 30 builds in any 10 minutes, and 2 projects building at once. You can ask for higher limits from your account page.

## How is Infill different from text-to-3D generators?

Text-to-3D tools produce a mesh that looks like the prompt. Infill produces exact, parametric CAD: dimensions are what you asked for, parts fit each other with the right clearances, and you can change one number without starting over. That suits functional parts. It is not suited to organic shapes such as figurines.

## Can my agent already write CAD code without Infill?

It can write the code, but it can't see or check the result. In Infill the agent builds the model, looks at renders of it, measures it, and reads print and fit checks, then fixes problems before you look.

## What can I make with it?

Mounts, brackets, clips, adapters, enclosures, organizers, multi-part mechanisms with hinges and sliding fits, and geometric models split to fit the plate. See [Describe a part](/docs/describing-parts) for example requests.

## Who owns the designs?

You do. Projects are private to your account. See [Your designs and data](/docs/your-designs-and-data).

## Can I edit a design by hand?

Yes. Drag parameters, add or edit design checks, or open the [code workspace](/docs/code-workspace) and change the model code directly.

## Can I import an STL or STEP file?

Not yet. Infill models from a description, not from an existing file. To design around an existing object, describe it as a [reference part](/docs/reference-parts).

## Is Infill open source?

Yes, under the AGPL-3.0 license. You can run it on your own machine.

## How do I get help?

Check [Troubleshooting](/docs/troubleshooting), or email [hello@infill.build](mailto:hello@infill.build).
