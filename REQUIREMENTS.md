# Mindmap features and requirements

The tables describe supported workflows and constraints. Acceptance checks describe how to verify behavior. Recorded results identify checks already performed. The [README](README.md) covers setup and usage.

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

## Browser workflows

These requirements expand MM-02 through MM-05 and MM-10. The checks below describe expected results. Historical test results are listed separately.

| ID | Requirement | Acceptance check |
| --- | --- | --- |
| MM-13 | Show a starter map once on first initialization. List saved maps by recent update on load, open the first available map, and allow starting from an empty list. | Delete the last map, restart the service, and create a new map. The starter map stays deleted. |
| MM-14 | Show save progress and errors. Support immediate Save and Ctrl/Cmd+S, finish pending saves before switching maps, and warn on page exit with unsaved changes. | Edit a title, switch maps immediately, and reopen it. Simulate a failed save and check the local edit remains recoverable. |
| MM-15 | Keep up to 40 undoable document edits per browser session on the current map. A new edit clears redo. Switching maps resets the edit history. | Undo a drag, redo it, then undo and make another edit. Check redo availability before and after a switch. |
| MM-16 | Provide standalone topics and child branches. Expand a collapsed parent when adding a child. Support double-click editing, canceling edits, and deletion of selected topics with their incident links. | Delete two selected topics and undo once. Check the topics and links return together. |
| MM-17 | Support rounded, rectangular, elliptical, diamond, and note shapes. Shape changes affect the primary topic. Fill and text color apply to the selection as specified in MM-11. | Select differently shaped topics, change shape, and check the other shapes. Apply a color and undo. |
| MM-18 | Handle shared descendants, disconnected components, and cycles. A topic reachable by another expanded path stays visible when a branch collapses. | Connect two parents to one child, collapse one parent, and check the other path. Fit a map containing a cycle and an isolated topic. |
| MM-19 | Support two-step connection editing with an optional label, cancellation, and removal. Batch Connect preserves existing labels and directions, avoids duplicate pairs, and expands collapsed sources. | Relabel an edge, select its endpoints in reverse order, and connect again. Check that one labeled edge remains. |
| MM-20 | Zoom around the pointer with the wheel, zoom with buttons, and fit visible topics. Render compact blocks at overview scale and restore editable topics when zoomed in. | Pan and zoom a large map, fit it, then zoom in and edit a topic. Check wire alignment after resizing. |
| MM-21 | Support keyboard editing from the canvas. Insert adds a topic, Tab adds a child when the canvas has focus and a topic is selected, Enter edits, Delete removes selected topics, and Escape clears selection or connection mode. Support Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z outside text controls. | Exercise shortcuts and confirm editing text in a dialog leaves the canvas untouched. |
| MM-22 | Accept pasted text and images, file selection, and file drops. Support PNG, JPEG, GIF, WebP, plain text and Markdown files. Allow image replacement and removal. Text creates a child when targeted or a standalone topic otherwise. | Attach an image to an existing topic, replace and remove it, and drop text on a parent and on empty canvas. |
| MM-23 | Export current edits, even when unsaved, including images, styling, positions, collapse state, and labeled connections. Import into a separate map. | Export after a conflicting save and reimport. Verify both the original and the new map are available. |

## Terminal workflows

| ID | Requirement | Acceptance check |
| --- | --- | --- |
| MM-24 | Browse, open, create, import, and rename maps. Show each topic once in a keyboard-navigable outline, including disconnected and cyclic components. Support Unicode editing and image-only topic placeholders. | Open a graph with a cycle and an isolated topic. Check that all topics are reachable and each appears once. |
| MM-25 | Mark unsaved edits, offer save, discard, or cancel on exit, and require confirmation before deleting a topic. Remove incident links on deletion. Export JSON without overwriting an existing file. | Cancel a deletion and an exit, then save and reopen. Try exporting to an existing path and check its contents. |
| MM-26 | Preserve browser layout, styles, images, and existing connections during unrelated terminal edits. Support named snapshots, confirmed restore into an unsaved working copy, and confirmed push when a remote is configured. | Edit a title in the terminal and compare the graph before and after save. Restore a version, then save explicitly and reopen it in the browser. |

**Known terminal limitation:** The outline shows a shared topic under the first parent encountered. Additional incoming links and connection labels are absent from the outline. The saved map can contain more connections than the outline shows. See MM-37 for the outstanding requirement.

## Storage, security, and version history

| ID | Requirement | Acceptance check |
| --- | --- | --- |
| MM-27 | Require HTTP Basic authentication for the browser assets and map API. Reject non-JSON writes and mismatched request origins. The terminal client prompts for a password and refuses redirects. | Request an asset and the map list without credentials. Try a cross-origin write and a terminal redirect. Verify no map change or credential forwarding. |
| MM-28 | Use map revisions for both updates and deletes. Reject stale writes with HTTP 409. Keep the local copy available for export after a conflict. | Open a map in two clients, save in one, and attempt to overwrite or delete from the stale client. Check the newer revision survives. |
| MM-29 | Validate version 1 JSON, including unique topic IDs, valid endpoints, finite positions, supported shapes, and colors. Reject self-links and duplicate directed links. Enforce MM-03 limits, 160-character titles and link labels, 10,000-character topic text and 8 MiB per decoded image. | Exercise boundary values and malformed input. Confirm rejected requests leave saved maps intact. The total request limit applies even when individual fields fit. |
| MM-30 | Keep ordinary saves separate from Git snapshots. Show up to 50 recent snapshots per map. Skip identical snapshots. Restore without rewriting history and retain committed versions after map deletion. | Save a snapshot twice, edit, restore, and compare the history. Verify the committed JSON remains in Git after deleting the live map. |
| MM-31 | Allow an explicit, confirmed, non-forced SSH push of committed versions across all maps to the remote `mindmap` branch. Require a configured key and verified host key. Keep private key material in temporary storage. | Check the push action is hidden without a remote. With a disposable SSH remote, verify host verification, branch contents, and rejection of divergent history. Remote integration remains unverified. |
| MM-32 | Run the container as a non-root user. Keep working maps in SQLite and snapshots in the named volume. Support a configurable host port and loopback binding by default. | Verify the runtime user and default binding. Recreate the container with the same volume and reopen both a saved map and its snapshot history. |

## Input and navigation details

| ID | Requirement | Acceptance check |
| --- | --- | --- |
| MM-33 | Use Ctrl, Cmd, or Shift clicks to toggle topics in the selection. Right-clicking a member retains the group. Offer single-topic edit, branch, and attachment actions only for one topic. Show Disconnect when a connection lies within the selection. | Toggle a group member off and on, check menu actions before and after connecting, and dismiss with Escape or an outside click. |
| MM-34 | Show map and topic actions with keyboard-operable buttons. Keep the map menu and collapse control reachable while the sidebar is hidden. | Tab through the controls, dismiss the menu with Escape, and check where focus returns. |
| MM-35 | In the browser, import version 1 JSON as a new map, save before switching, and fit the map after opening it. Confirm replacement before restoring a saved version. | Cancel a restore, then confirm it and reopen the map. Check the restored content and earlier snapshots. |
| MM-36 | Provide the terminal client with a configurable server origin and username. Accept HTTP or HTTPS origins and reject URLs containing credentials, non-root paths, queries, or fragments. | Check valid and invalid origins using synthetic credentials. |

## Requested behavior awaiting implementation

| ID | Requirement | Current gap and acceptance check |
| --- | --- | --- |
| MM-37 | The terminal outline must make shared connections identifiable, including when two distinct topics have the same text and point to one shared target. | Open gap in `tui.py` (`outline`). With two same-named parents and one shared child, verify that both relationships can be identified and that the child remains a single editable topic. |

## Recorded regression checks

MM-10 rendering regression check: the canvas CSS bounds must match the topic viewport while its backing buffer follows display scale. Verified at 1× and 2×, including Connect, Disconnect, Undo, Redo, reload, and an unrelated line.

MM-10 action regression check: selecting two topics and choosing Connect from either toolbar or context menu draws the direct line immediately. Disconnect in either location removes it. Chromium verified both entry points, reload and undo/redo. Single-topic labeled link editing also passed.

MM-10 focus regression check: pressing a context-menu button must allow its click to run even where buttons do not take focus. Verified failure before and success after the fix in Linux WebKit with focus loss simulated. Chromium passed. The user confirmed the fix in native Safari before merging.

## Distribution requirements

| ID | Requirement | Evidence and verification |
| --- | --- | --- |
| MM-12 | Distribute Mindmap under the [MIT License](LICENSE). Retain its copyright and permission notices in all copies or substantial portions of the software, including the Docker image. | Issue #11. Check the README license link and compare the image's `/app/LICENSE` with the repository's `LICENSE`. |
