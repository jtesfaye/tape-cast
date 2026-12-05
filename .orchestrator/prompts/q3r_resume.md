RESUMING after an interruption. You were killed mid-way through Step 2.3 (q3_render). Your work-in-progress was committed as-is on the current branch `wip/phase2-render` as commit 4936aa1 "WIP Phase 2.3 ... (interrupted mid-step, unverified)". The full Step 2.3 instructions are in .orchestrator/prompts/q3_render.md — re-read them.

Do this:
1. Review what's on this branch (git show --stat HEAD, read the new/changed files) and compare against every item in q3_render.md. Identify what's missing, half-done, or broken.
2. Finish Step 2.3 completely: primitives, mappers (lines/panes/markers), reconcile-by-layer-id, viewport preservation helper + vitest (fitContent never called, setVisibleLogicalRange receives saved range), legend, error toast with "Copy Traceback for Agent".
3. Verify: npm run typecheck, npm run build, npm test, npm run test:py, and npm run smoke must all pass (smoke must still end with SMOKE_ALL_OK). Fix anything failing.
4. Commit on this branch with message "Phase 2.3: zone/ray primitives, line/pane/marker mappers, legend, error toast, viewport preservation". Do not push, do not merge, do not switch branches.
Report what you found in the WIP, what you changed, and each command's result.
