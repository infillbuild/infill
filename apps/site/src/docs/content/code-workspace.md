---
title: Code workspace
description: Every Infill model is a build123d Python script. The optional code workspace lets you read it, edit it, add files, and build your own changes with Cmd+Enter.
updated: 2026-12-17
---

Every Infill design is a Python script written with [build123d](https://github.com/gumyr/build123d). You never need to open it, but the code workspace is there if you want to read what the agent wrote or change it yourself.

## Open it

Select **Code** beside **Share**, or press ⌘E (Ctrl+E on Windows and Linux). An editor opens below the model and can be resized.

## Edit and build

| Action              | Shortcut |
| ------------------- | -------- |
| Save all edits      | ⌘S       |
| Save and build      | ⌘Enter   |
| Search across files | ⌘⇧F      |

A build from the workspace works like the agent's: it saves a version and runs every check. You can compare your edits against the last build before you run them.

## Files

A project starts with `model.py`. You or the agent can add more files, including in folders such as `components/sizes.py`, and import them from `model.py`. [Design checks](/docs/design-checks) live in `checks.py` or in files under `checks/`.

## What a model looks like

A model is plain build123d plus a `model()` function that says what gets printed and how the parts fit together:

```python
from build123d import *
import infill

wall = infill.param("wall", 2.4, unit="mm", min=1.2, max=6)
on_plate = (Align.CENTER, Align.CENTER, Align.MIN)

def model():
    tray = Box(40, 30, 10, align=on_plate) - Pos(0, 0, wall) * Box(40 - 2 * wall, 30 - 2 * wall, 10, align=on_plate)
    lid = Pos(0, 0, 10) * Box(40, 30, 2, align=on_plate)
    tray, lid = infill.Part("Tray", tray), infill.Part("Lid", lid, print_down="+Z")
    return infill.Assembly("Tray with lid", [tray, lid], joints=[infill.Joint(lid, tray, "rest")])
```

- `infill.param` declares a [parameter](/docs/parameters).
- `infill.Part` names a printed part; `print_down` is the side that faces the plate.
- `infill.Joint` says how two parts connect, and `infill.Assembly` is the finished object.

## Working alongside the agent

When you edit a project the agent is also working on, your edit wins: the agent is told what you changed on its next call and has to read the files again before editing. It cannot silently overwrite your work.

## Where the code runs

Model code runs in an isolated sandbox with no network access, one per project. It never runs on your computer or on Infill's own server.
