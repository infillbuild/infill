---
title: Reference parts
description: A reference part models the object your design fits around, such as a phone or a pipe. Infill shows it see-through, checks fits and overlaps against it, and leaves it out of prints and exports.
updated: 2026-12-17
---

A reference part is a model of the thing your design is for: the phone a stand holds, the pipe a clamp grips, the board inside a case. It sits in the assembly so fits can be checked against it, but it is never printed.

## Why use one

Without the real object in the model, the agent only has numbers to work from. With a reference part:

- you can see whether the phone actually sits in the stand;
- Infill reports where your part overlaps the object;
- joints between your part and the object are checked like any other, so a "snug" case gets the right gap.

## Add one

Ask your agent, and give the measurements:

> Add the phone as a reference part: 78 × 163 × 11 mm with 9 mm corner radius. The stand should hold it snugly.

Simple shapes are enough. A box with rounded corners stands in well for a phone; a cylinder for a pipe.

## How it appears

- **In the viewport:** see-through, so your own parts stay readable.
- **In checks:** overlaps and joints with it are checked.
- **In print checks:** skipped. It has no walls or overhangs to verify.
- **On plates and in exports:** left out. It never reaches your slicer.

## Tips

- Measure the real object, including its case or cable if those stay on.
- Model only what touches your part. The back of a phone matters for a stand; its camera bump matters only if the stand covers it.
- If your design is nothing but reference parts, there is nothing to print yet, and Infill says so.
