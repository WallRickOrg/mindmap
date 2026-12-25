# Mindmap

Mindmap runs on your Docker host. The browser editor and Linux terminal client share the same saved maps. The app loads its interface and assets from the host, uses no third-party services, and contacts a Git server only when you explicitly push versions to a configured remote.

See [Features and requirements](REQUIREMENTS.md) for the project’s supported behavior and verification notes.

## Run with Docker Compose

1. Copy `.env.example` to `.env`. Set `MINDMAP_USER` and `MINDMAP_PASSWORD_B64` to your chosen credentials. To encode your password in Bash, run:

   ```bash
   read -rsp 'Mindmap password: ' mindmap_password
   printf '\n'
   printf '%s' "$mindmap_password" | base64 -w0
   printf '\n'
   unset mindmap_password
   ```

2. Set `MINDMAP_BIND` to the Docker host's LAN IP and change `MINDMAP_PORT` if needed. The sample uses loopback. Set the file permissions with `chmod 600 .env`.
3. Run `docker compose up --build -d`, then open `http://DOCKER_HOST_IP:8093/` and sign in with your username and **decoded** password.

After editing credentials in an existing deployment, apply them with `docker compose up -d`. HTTP Basic authentication does not encrypt credentials in transit. Keep the HTTP demo on a trusted LAN, or serve it behind an HTTPS reverse proxy.

The Compose named volume stores SQLite maps, image attachments, and the Git history. It survives container recreation and ordinary `docker compose down`. JSON exports back up individual maps, including attachments. To back up the entire volume, stop the service first so the SQLite files and Git repository are consistent.

## Browser editor

- Create or import a map from the sidebar. Changes autosave. **Save** and **Ctrl+S** also save immediately.
- Use **Topic** to add a standalone topic, or select a topic and use **Branch** to add a child. Double-click a topic to edit it. Drag topics to move them.
- Use **Shape**, **Fill**, and **Text** to style the selected topic. When multiple topics are selected, **Fill** and **Text** apply to the whole selection in one undoable edit. Use **Connect** and select a second topic to add, relabel, or remove a connection. Collapse a topic to hide descendant branches, or press **Delete** with a canvas topic selected to remove that topic and its connections.
- Right-click a topic for edit, add, connect, attach, and delete actions. Hold **Ctrl**, **Cmd**, or **Shift** while clicking to add or remove topics from the selection. Use **Connect** from the toolbar or right-click menu to link consecutive selected topics in selection order. Connect retains existing links and expands collapsed sources to show the lines. **Disconnect** removes links whose two endpoints are selected. Undo reverses either batch.
- Drag the canvas to pan and use a scroll wheel, the zoom buttons, or **Fit**. At overview zoom, topics render as compact blocks. Zoom in to edit them.
- Paste text or a raster image while focused outside a text field. **Attach file** and drag-and-drop accept PNG, JPEG, GIF, WebP, and plain text. An image attaches to the selected or dropped-on topic, or creates a topic if no target is selected. Pasted text and text files create topics.
- **Export JSON** includes the current map, including unsaved edits and image data. **Import JSON** creates a new map. The API accepts up to 20,000 topics, 60,000 connections, and 48 MiB per request. Each image can be up to 8 MiB and each topic can contain up to 10,000 characters.
- Use **Undo** and **Redo** for the last 40 editing actions in the current session. If another browser tab or terminal editor saves first, the app preserves your local edits and reports a conflict. Export them before reloading, or import the export as a new map.

## Git version history

**Version history** saves named snapshots in a local Git repository inside the volume. Open it to restore a snapshot to the current map. Restoring changes the working copy and leaves snapshots in history. Deleting a map from the sidebar leaves its committed versions in the repository.

To enable remote backup, supply `MINDMAP_GIT_REMOTE` as an `ssh://git@host/owner/repository.git` URL, `MINDMAP_GIT_SSH_KEY_B64` as a dedicated base64-encoded SSH private key with write access, and `MINDMAP_GIT_KNOWN_HOSTS` as a verified SSH host-key entry. The container decodes the key into temporary storage. Recreate the service and use **Push versions** to send snapshots from all maps to the remote's `mindmap` branch. Use a fresh branch and a single writing instance. Pushes are non-forced. The editor does not pull or merge remote histories. To recover a remote snapshot manually, clone the repository and import the relevant version 1 JSON from `maps/`.

## Linux terminal editor

Run this from the source directory with Python 3 and a terminal that supports curses:

```bash
python3 tui.py http://DOCKER_HOST_IP:8093 --user mindmap
```

Enter your decoded password when prompted. The terminal uses an outline of the same map. It supports renaming maps, editing and adding topics or branches, deleting topics, manual saves, JSON import/export, and Git snapshots and restoration. Use the browser for canvas layout, styling, and image editing.

## License and contributions

Mindmap is available under the [MIT License](LICENSE). You can use, modify, and distribute it for commercial or noncommercial purposes. Include the copyright and permission notices in all copies or substantial portions of the software.

Pull requests are welcome. Contributions are accepted under the same MIT License.
