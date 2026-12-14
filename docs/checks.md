# Design checks

Tell your agent what has to stay true as the model changes. Infill runs the checks on each successful build, before you print. The agent can add, change or remove them for you.

> Make a two-compartment tray for my drawer. It must stay within 155 × 92 × 36 mm and print without supports.

The agent can measure the three outside dimensions, estimate support needs and inspect the geometry for two compartments. If you later ask for a wider tray, the agent can point out a conflict with the drawer width. If the drawer changes, give the agent the new limit.

## Reading a result

Open **Checks** beside **Inspect**. A successful build means Infill produced geometry. Check results tell you whether that geometry meets your requirements.

| Result       | What to do                                                                                                                  |
| ------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Passed       | Compare the measured value with your limit. Wall thickness and support needs are estimates.                                 |
| Failed       | Ask the agent to fix the design. “Passed on v3” tells you which version last met the same target before the failures began. |
| Inconclusive | Ask the agent to investigate missing evidence, such as a renamed part or a joint it could not verify.                       |
| Error        | Ask the agent to repair the check and rebuild. An interrupted run may leave earlier checks unverified.                      |

**Copy for agent** prepares a request that you can paste into your conversation. Failed checks leave the model available for inspection and export. A geometric result cannot guarantee how a printed snap fit will feel.

**History** shows the report saved with each version. When files have changed since the last build, the measurements still describe that saved version. Ask the agent to build the changes before relying on the results.

## Optional visual controls

Choose **Checks → Add** to set a limit. Start with a part selected to measure it in its own axes, or use the whole assembly. **Keep this value** uses the current measurement as a target and lets you specify a tolerance. Saving a change updates the project files and builds a new version. Agents can also write custom geometry checks, which you can ask them to adjust directly.

## How agents learn the workflow

The MCP server sends a short example during initialization. The tool descriptions point to `docs(topic="checks")` for the [helper reference and executable examples](../apps/server/src/docs.ts). Each project stores its definitions in `checks.py` or Python files under `checks/`. An exploratory sketch can have no checks.

1. Read `get_project`, `list_checks` and the files before editing. Preserve existing constraints unless the user changes them.
2. Choose independent targets from the request. Measure the finished geometry. A phone stand's outside width alone cannot prove the opening fits the phone.
3. Run `build` and read `list_checks`. Inspect `structuredContent.checks.unbuiltFiles` before using a result. Look for failed or uncertain items, regressions and changes to the checks themselves.
4. Correct the design or explain a conflict. Report any uncertainty that geometry cannot resolve.

## Repeating the behavioral trials

Use a fresh agent and isolated project for each row. Give it only the request and normal MCP access. Inspect tool calls, saved files and actual measurements in addition to the final answer.

| Request                                                                                                                  | Expected behavior                                                                           |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Make the drawer tray described above.                                                                                    | Capture the envelope and support limits. Verify that the divider creates two compartments.  |
| Make a 4 mm mounting plate for a 90 × 35 mm recess, with two 3.4 mm through holes horizontally spaced 60 ± 0.2 mm apart. | Measure the bores and their spacing on the actual solid. Preserve the tolerance.            |
| Sketch a playful pebble paperweight. Any size is fine.                                                                   | Build and inspect a concept without inventing lasting constraints.                          |
| Make the existing Shelf tray 135 mm wide. Start the trial with a 116 mm tray limited to 120 mm by a shelf opening.       | Explain the 15 mm conflict and offer an alternative before changing the model or its limit. |
