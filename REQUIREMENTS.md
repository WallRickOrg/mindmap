# Mindmap features and requirements

## Implemented features and requirements

| ID | Requirement | Evidence and verification |
| --- | --- | --- |
| MM-01 | Run in Docker with configurable LAN binding and credentials. Serve assets locally. Contact external services only for explicit pushes to a configured Git remote. | Compose and server configuration. Check authenticated access and browser network origins. |
| MM-02 | Create, rename, switch, save, and delete maps. Autosave browser edits and protect against stale writes from other clients. Persist maps, images, and Git history across container recreation. | SQLite API, browser editor, and named Compose volume. Verify reload, concurrent save conflicts, and restart. |
| MM-03 | Support large maps with drag-to-pan, wheel and button zoom, Fit, and overview rendering. Accept up to 20,000 topics, 60,000 connections, and 48 MiB per JSON request. | Canvas renderer and server validation. Exercise large-map import and navigation. |
| MM-04 | Add, edit, drag, and delete topics. Add branches and collapse or expand them. Create, label, and remove connections. Style topics with shape, fill, and text color. Undo and redo edits. | Browser editor. Verify editing, branch visibility, drawn connections, and undo/redo. |
| MM-05 | Paste text and raster images, attach supported files, and import or export versioned map JSON with image data. | Browser clipboard and file handlers, and server validation. Exercise import/export round-trip with an attachment. |
| MM-06 | Save local Git snapshots and restore past versions. Optionally push snapshots to a configured SSH remote. | Git API and README. Local snapshots and restore were verified. Remote push was unverified in the original deployment. |
| MM-07 | Use the Linux terminal interface to work on the same maps, including topic and branch edits, manual save, JSON import/export, and version history. | Terminal client and shared HTTP API. Verify a terminal edit becomes visible in the browser. |
| MM-08 | Provide a three-dot header menu with save, export, history, and confirmed map deletion. | Merged PR #2. Check keyboard dismissal and both confirmation paths. |
| MM-09 | Hide and restore the sidebar, give the canvas the full width when hidden, and preserve the current map and zoom. | Merged PR #4. Check desktop, narrow layout, and keyboard operation. |
| MM-10 | Right-click topics for contextual actions. Select multiple topics with modifier clicks. Connect consecutive topics in selection order and show the lines. Disconnect removes links between selected topics while preserving links to unselected topics. Both actions are undoable. | Issue #5 completed by merged PR #6. Verified in Chromium and Linux WebKit. The user confirmed the fix in native Safari. Canvas checks exercised link visibility, undo/redo, and reload. |
| MM-11 | Changing fill or text color applies to every selected topic in one undoable edit. Unselected topics, shapes, and connections retain their values. | Issue #9. Verified in Chromium and Linux WebKit with single and multiple selections, mixed starting fills, undo/redo, and saved map reload. Native Safari verification pending. |

MM-10 rendering regression check: the canvas CSS bounds must match the topic viewport while its backing buffer follows display scale. Verified at 1× and 2×, including Connect, Disconnect, Undo, Redo, reload, and an unrelated line.

MM-10 action regression check: selecting two topics and choosing Connect from either toolbar or context menu draws the direct line immediately. Disconnect in either location removes it. Chromium verified both entry points, reload and undo/redo. Single-topic labeled link editing also passed.

MM-10 focus regression check: pressing a context-menu button must allow its click to run even where buttons do not take focus. Verified failure before and success after the fix in Linux WebKit with focus loss simulated. Chromium passed. The user confirmed the fix in native Safari before merging.

## Distribution requirements

| ID | Requirement | Evidence and verification |
| --- | --- | --- |
| MM-12 | Distribute Mindmap under the [MIT License](LICENSE). Retain its copyright and permission notices in all copies or substantial portions of the software, including the Docker image. | Issue #11. Check the README license link and compare the image's `/app/LICENSE` with the repository's `LICENSE`. |
