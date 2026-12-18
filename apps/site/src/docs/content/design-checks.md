---
title: Design checks
description: Design checks are limits that must stay true as an Infill model changes, such as a maximum width or a hole spacing. They run on every build, and you can add them by asking your agent or in the Checks tab.
updated: 2026-12-17
---

A design check is a requirement that must stay true as the model changes: a maximum size, a hole spacing, "prints without supports". Infill runs every check on each successful build and shows which passed.

## Add checks by asking

State the requirement when you describe the part, or at any time after:

> Make a two-compartment tray for my drawer. It must stay within 155 × 92 × 36 mm and print without supports.

The agent saves the limits as checks. If you later ask for something that breaks one, such as a wider tray, the agent can point out the conflict before changing anything. If the requirement itself changes, tell the agent the new limit.

## Read the results

Open **Checks** beside **Inspect**.

| Result       | What to do                                                                                                |
| ------------ | --------------------------------------------------------------------------------------------------------- |
| Passed       | Compare the measured value with your limit. Wall thickness and support needs are estimates.               |
| Failed       | Ask the agent to fix the design. "Passed on v3" tells you the last version that met the same target.      |
| Inconclusive | Ask the agent to investigate; evidence is missing, such as a renamed part or a joint it could not verify. |
| Error        | Ask the agent to repair the check and rebuild.                                                            |

**Copy for agent** prepares a request you can paste into your chat. A failed check doesn't lock anything: you can still inspect and export the model.

## Add or edit a check yourself

1. Open **Checks** and choose **Add**, or pick an existing check to edit.
2. Select a part first to measure it along its own axes, or leave nothing selected to measure the whole assembly.
3. Choose the kind of limit: at least, at most, or equal within a tolerance. **Keep this value** takes the current measurement as the target.
4. Save. Infill updates the project and builds a new version.

Besides dimensions, checks cover wall thickness, number of copies, number of plates, supports, printer fit and joints.

## Checks and versions

Each version keeps the check report from its build, which you can see in **History**. If files have changed since the last build, the results still describe the last built version; build again before relying on them.

## What checks can't do

A check verifies geometry. It can't guarantee how the physical print turns out, and wall and support results are estimates. A sketch or a decorative model doesn't need any checks at all.
