---
title: Versions and comparing
description: Every successful build in Infill is saved as a version. Compare any two versions side by side or as an overlay to see what the agent changed, and restore an earlier version at any time.
updated: 2026-12-21
---

Every successful build is saved as a version, with a summary and who made it: you or the agent. You can compare any two versions to see exactly what changed, and restore an earlier one.

## See the history

Open **History** in the right panel. Select a version to look at it as it was built, with its own check report. While you look at an older version the project is read-only; return to the latest version to edit.

## Compare two versions

1. In **History**, choose **Compare** on a version.
2. Pick the two versions to compare.
3. Switch between **Before**, **After** and **Overlay**. Overlay shows the earlier shape as a ghost over the new one, with added and removed material marked.

While comparing:

- **Inspect** lists what changed: parts, placement, parameters, print results and checks.
- Click a changed part to focus on it.
- Hold Space for a quick look back at the earlier version.
- **Share** copies a link to the same pair of versions.

Close the comparison to return to where you were. The two versions stay fixed even if the agent keeps building.

## Review what the agent did

After a longer session, ask the agent what it changed:

> Compare the version we started with against the latest one and tell me everything that changed.

The agent runs the same comparison and gives you a link that opens it in your browser. This is a good way to catch a change you didn't ask for.

## Restore an earlier version

In **History**, select the version and choose **Restore**. Infill builds its files as a new version on top, so nothing in between is lost.

## Sharing

**Share** adds people to the project by email address, and **Copy link** in it copies a link to the project or to what you are looking at. Links only work for people the project is shared with. See [Your designs and data](/docs/your-designs-and-data#sharing-a-project).
