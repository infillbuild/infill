---
title: Troubleshooting
description: Fixes for common Infill problems: the agent can't connect or sign in, a build fails or times out, a limit is reached, the model looks wrong, or the slicer link doesn't open.
updated: 2026-12-17
---

Find the symptom below. If your problem isn't here, email [hello@infill.build](mailto:hello@infill.build) and say what you did and what happened.

## Connecting

### The agent has no Infill tools

Most agents load MCP servers at startup. Quit and reopen the agent, or start a new session. In Claude Code, `claude mcp list` shows whether `infill` is registered.

### The agent says it is unauthorized or needs to sign in

Start the sign-in from the agent: in Claude Code, run `/mcp`, pick `infill` and authenticate. If that doesn't help, remove the server and add it again. See [Connect your agent](/docs/connect-your-agent).

### The agent can't find my project

The agent sees the projects of the account it signed in with. Check that it's the same account you use in the browser, and ask it to list your projects.

## Building

### The build fails with an error

A build error is a mistake in the model code, and the agent gets the message with a line number. It normally fixes this by itself; if it stops, ask it to read the error and try again. Failed builds don't save a version, so your last good version is untouched.

### The build times out

Very detailed geometry, such as hundreds of small features or fine text, can take too long. Ask the agent to simplify: fewer repeated features, larger fillets, or the detail on one part only.

### The headline says "Problems" or "Checks incomplete"

The model built, but something needs attention: an overlap, a part too big for the plate, a blocked hinge, or a check that couldn't be finished. Open **Inspect** and **Checks**, or ask the agent what the build report says. See [Print checks](/docs/print-checks).

### "30 builds started in the last 10 minutes"

You reached the build limit. The message says how many seconds to wait. See [Pricing and limits](/docs/pricing-and-limits), where you can also ask for more.

### "The server is very busy" or "projects are building at once"

Either you have two projects building already, or all build capacity is in use. Wait a moment and build again.

## The model

### The part isn't what I asked for

Say what's wrong as specifically as you can, and [show it which face](/docs/giving-feedback#show-which-part-you-mean) you mean. One change per message works best.

### The agent changed something I didn't ask it to

Ask it to compare the version before with the latest and list every change, or open **History** and use **Compare**. Restore the earlier version if needed. See [Versions and comparing](/docs/comparing-versions).

### The browser doesn't show what the agent is doing

The browser never switches projects by itself. Open the link the agent gave you, or pick the project on the projects page. Inside a project, new builds appear as they finish.

### A slider is missing for a dimension I want to change

Ask the agent to make that dimension a parameter. See [Parameters](/docs/parameters).

## Printing

### "Open in Bambu Studio" does nothing

Bambu Studio has to be installed on this computer, and your browser has to be allowed to open it. If nothing happens, download the 3MF from **Export** and open it in the slicer yourself.

### The part doesn't fit after printing

Measure the printed part and the thing it fits, and give the agent both numbers. Printers differ; a parameter for the clearance lets you tune the fit without redesigning.

### My printer isn't listed

Pick the closest profile by build volume and export STL or 3MF for your own slicer. See [Supported printers and agents](/docs/supported-printers-and-agents).

## Account

### I didn't get the confirmation email

Check your spam folder, then request a new link from the sign-in page. Emails come from `hello@mail.infill.build`.

### I can't create another project

You have 25 projects, the limit per account. Delete one you no longer need, or ask for a higher limit from your [account page](/account).
