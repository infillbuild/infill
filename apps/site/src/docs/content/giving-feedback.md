---
title: Give feedback and iterate
description: How to get from a first build to the part you want in Infill: look at the result, tell your agent what to change, show it exactly which face you mean, adjust dimensions yourself, and go back when a change was wrong.
updated: 2026-12-17
---

The first build is rarely the final part. You get there the way you would with a person: look at the result, say what should be different, and repeat. This page covers the ways to give that feedback and how to keep the back-and-forth short.

## The loop

1. **Look at the build.** Open the project and turn the model around. Check the parts that matter to you first: does it hold what it should, are the holes where you need them?
2. **Say what to change** in your chat with the agent, in plain words.
3. **The agent builds again.** The new version appears in your browser, and the old one is kept.
4. **Repeat** until it's right, then [export it](/docs/export-and-slicing).

## Say what to change

Write the way you'd explain it to someone at the workbench. You don't need CAD terms.

> The back plate is too thin, make it 4 mm.

> Move the two screw holes further apart, 60 mm between centers.

> The phone slides out. Add a lip at the front, about 5 mm high.

Feedback works best when it is:

- **One thing at a time.** A single change builds quickly, and you can see at a glance whether it worked. Five changes in one message are harder to check.
- **Specific.** "Make it stronger" leaves the agent guessing. "Thicken the arm to 6 mm" doesn't.
- **About the result, when you're unsure of the fix.** "The lid falls off when I tip the box" is fine. The agent will propose how to solve it.

## Show which part you mean

Sometimes words are ambiguous: which edge is "the front edge"? Instead of describing it, click it and send the agent a link.

1. In the project, click a face, an edge or a corner of the model. Hold Shift and click to select more than one.
2. Press ⌘L (Ctrl+L on Windows and Linux), or right-click and choose **Copy link**.
3. Paste into your chat and add what you want.

What you paste looks like this:

```text
Bracket · top face (planar, +Z, 59 × 38.87 mm) https://infill.build/l/019a4f6e-2b7c-7d3e-9f10-5c8a1e2d3b4f
```

Followed by your instruction:

> round these corners, 3 mm

The agent opens the link and learns exactly what you selected, how big it is, and how it looks from where you were viewing it. If the model has changed since you copied the link, Infill finds the same spot again in the newest version.

> **Note:** The agent can't see your screen. It doesn't know what you click or which way you've turned the model unless you paste a link.

## Change a dimension yourself

For a number you want to try out, such as a wall thickness or an angle, you don't need the agent. Drag its slider in the **Inspect** tab and release; Infill rebuilds and saves a new version. See [Parameters](/docs/parameters).

The agent is told what you changed the next time it works on the project, so you don't have to report it, and it won't undo your change by accident.

## Check what changed

After a few rounds, make sure only what you asked for is different:

- Open **History** and choose **Compare** to see two versions side by side or overlaid.
- Or ask the agent: "Compare the version we started with against the latest and list everything that changed."

See [Versions and comparing](/docs/comparing-versions).

## Go back

Every successful build is kept as a version, so a wrong turn costs nothing. Open **History**, pick the version you liked, and choose **Restore**. You can also just tell the agent: "Go back to the version before you added the lip."

## Feedback after printing

The most useful feedback comes from the printed part. Measure what's off and give the agent the numbers:

> I printed it. The pipe is 32.4 mm and the clamp opening measures 32.1 mm, so it's too tight. Open it up.

If you expect to tune a fit more than once, ask the agent to make that gap a parameter, so you can adjust it yourself next time.

## Make a requirement stick

If something must stay true through all the changes, such as "never wider than 120 mm", say so once. The agent saves it as a [design check](/docs/design-checks), and every later build is tested against it.
