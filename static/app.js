"use strict";

const $ = id => document.getElementById(id);
const viewport = $("viewport");
const layer = $("nodes");
const canvas = $("wires");
const context = canvas.getContext("2d");
const elements = new Map();
const empty = () => ({version: 1, title: "Untitled map", nodes: [], edges: []});
let doc = empty(), mapId, revision, list = [], selected, connecting;
// Set iteration preserves the order used when connecting a group.
const selection = new Set();
const topicActions = $("topic-actions");
let camera = {x: 0, y: 0, scale: 1};
let undo = [], redo = [], graph, drag, editTarget, editEdge, switchBusy = false;
let frame, saveTimer, pendingSave, generation = 0, saved = 0;
let updateTitle = false;

// Errors stay visible beside Save, including conflicts with another browser tab.
function status(message, error = false) {
  $("status").textContent = message;
  $("status").dataset.error = error;
}
function run(task) {
  return async event => {
    try { await task(event); }
    catch (error) { status(error.message, true); }
  };
}
async function api(path = "", method = "GET", body) {
  const response = await fetch("/api/maps" + path, {
    method,
    headers: body === undefined ? {} : {"Content-Type": "application/json"},
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || "Request failed");
  return value;
}
const endpoint = () => "/" + mapId;
function scheduleSave() {
  generation++;
  status("Unsaved");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => save().catch(error => status(error.message, true)), 650);
}
async function save() {
  clearTimeout(saveTimer);
  while (pendingSave) await pendingSave;
  if (!mapId || saved === generation) return;
  const target = generation;
  status("Saving…");
  pendingSave = api(endpoint(), "PUT", {map: doc, revision}).then(value => {
    revision = value.revision;
    saved = target;
    const entry = list.find(item => item.id === mapId);
    if (entry) entry.title = doc.title.trim() || "Untitled map";
    drawList();
    status(saved === generation ? "Saved" : "Unsaved");
  });
  try { await pendingSave; } finally { pendingSave = null; }
}
async function flush() {
  do { await save(); } while (mapId && generation !== saved);
}
window.addEventListener("beforeunload", event => {
  if (generation !== saved) {
    event.preventDefault();
    event.returnValue = true;
  }
});
function drawList() {
  $("maps").replaceChildren(...list.map(entry => {
    const button = document.createElement("button");
    button.textContent = entry.title;
    button.setAttribute("aria-current", entry.id === mapId);
    button.onclick = run(() => swap(() => open(entry.id)));
    return button;
  }));
}
function activate(value) {
  ({id: mapId, revision, map: doc} = value);
  select(null);
  topicActions.hidden = true;
  connecting = null;
  undo = [];
  redo = [];
  generation = saved = 0;
  $("title").value = mapId ? doc.title : "";
  graph = null;
  fit();
  drawList();
  status(mapId ? "Saved" : "No map open");
}
async function open(id) {
  if (id !== mapId) activate(await api("/" + id));
}
async function swap(task) {
  if (switchBusy) return;
  switchBusy = true;
  topicActions.hidden = true;
  viewport.inert = true;
  $("title").disabled = true;
  try { await flush(); await task(); }
  finally { switchBusy = false; viewport.inert = false; $("title").disabled = !mapId; repaint(); }
}
async function create(value) {
  const result = await api("", "POST", value);
  list.unshift({id: result.id, title: result.map.title});
  activate(result);
}

// Undo stores immutable document revisions. Unchanged topics and images are shared.
function apply(next, previous = doc) {
  undo.push(previous);
  if (undo.length > 40) undo.shift();
  redo = [];
  doc = next;
  changed();
}
function changed() {
  graph = null;
  // Restoring and undoing can remove topics that are still selected.
  if (selection.size || connecting) {
    graph = topology();
    for (const id of selection) if (!graph.index.has(id)) selection.delete(id);
    if (!selection.has(selected)) setPrimary([...selection].at(-1));
    if (!graph.index.has(connecting)) connecting = null;
  }
  if (document.activeElement !== $("title")) $("title").value = doc.title;
  scheduleSave();
  repaint();
}
function undoMove(from, to) {
  if (!from.length || switchBusy || drag) return;
  to.push(doc);
  doc = from.pop();
  changed();
  setPrimary(selected);
}
function findNode(id) {
  return graph?.index.get(id) || doc.nodes.find(node => node.id === id);
}
function replaceNode(id, props) {
  apply({...doc, nodes: doc.nodes.map(node => node.id === id ? {...node, ...props} : node)});
}
function select(id, additive = false) {
  if (!additive) selection.clear();
  if (id && additive && selection.has(id)) selection.delete(id);
  else if (id) selection.add(id);
  setPrimary(selection.has(id) ? id : [...selection].at(-1));
}
function setPrimary(id) {
  selected = id;
  const node = findNode(id);
  if (node) for (const field of ["shape", "fill", "color"]) $(field).value = node[field];
  repaint();
}

// An iterative walk handles deep branches and cycles. A topic stays visible if
// another expanded path reaches it, even when one of its parents is collapsed.
function topology() {
  const index = new Map(doc.nodes.map(node => [node.id, node]));
  const outgoing = new Map(doc.nodes.map(node => [node.id, []]));
  const incoming = new Set();
  for (const {source, target} of doc.edges) {
    outgoing.get(source)?.push(target);
    incoming.add(target);
  }
  const roots = doc.nodes.filter(node => !incoming.has(node.id)).map(node => node.id);
  function walk(seeds, seen, skipCollapsed) {
    const stack = [...seeds];
    while (stack.length) {
      const id = stack.pop();
      if (seen.has(id)) continue;
      seen.add(id);
      if (skipCollapsed && index.get(id)?.collapsed) continue;
      for (const child of outgoing.get(id) || []) if (!seen.has(child)) stack.push(child);
    }
    return seen;
  }
  const reached = walk(roots, new Set(), false);
  for (const node of doc.nodes) {
    if (reached.has(node.id)) continue;
    roots.push(node.id);
    walk([node.id], reached, false);
  }
  return {index, visible: walk(roots, new Set(), true), outgoing};
}
function coordinate(clientX, clientY) {
  const rect = viewport.getBoundingClientRect();
  return {x: (clientX - rect.left - camera.x) / camera.scale,
          y: (clientY - rect.top - camera.y) / camera.scale};
}
function canvasCenter() {
  const rect = viewport.getBoundingClientRect();
  return coordinate(rect.left + rect.width / 2, rect.top + rect.height / 2);
}
function fit() {
  const width = viewport.clientWidth, height = viewport.clientHeight;
  graph ||= topology();
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const node of doc.nodes) {
    if (!graph.visible.has(node.id)) continue;
    left = Math.min(left, node.x - 105); right = Math.max(right, node.x + 105);
    top = Math.min(top, node.y - 110); bottom = Math.max(bottom, node.y + 110);
  }
  if (!Number.isFinite(left)) { left = right = top = bottom = 0; }
  const scale = Math.max(.00001, Math.min(1.2, (width - 48) / (right - left || 1),
                                        (height - 48) / (bottom - top || 1)));
  camera = {scale, x: width / 2 - (left + right) / 2 * scale,
            y: height / 2 - (top + bottom) / 2 * scale};
  repaint();
}
function zoom(factor, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) {
  const scale = Math.max(.00001, Math.min(4, camera.scale * factor));
  const ratio = scale / camera.scale;
  camera = {scale, x: x - (x - camera.x) * ratio, y: y - (y - camera.y) * ratio};
  repaint();
}
function repaint() {
  if (!frame) frame = requestAnimationFrame(render);
}

// Keep DOM cost proportional to the visible viewport. At overview zoom the
// canvas draws small topics directly so fitting a huge map stays responsive.
function render() {
  frame = null;
  graph ||= topology();
  const width = viewport.clientWidth, height = viewport.clientHeight;
  const {x, y, scale} = camera;
  const ratio = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  viewport.style.backgroundSize = `${Math.max(12, 24 * scale)}px ${Math.max(12, 24 * scale)}px`;
  viewport.style.backgroundPosition = `${x}px ${y}px`;
  layer.style.transform = `translate(${x}px,${y}px) scale(${scale})`;
  $("zoom-value").textContent = `${Math.max(1, Math.round(scale * 100))}%`;
  const left = -x / scale, right = (width - x) / scale;
  const top = -y / scale, bottom = (height - y) / scale;
  const active = id => drag?.id === id ? drag.preview : graph.index.get(id);
  context.translate(x, y);
  context.scale(scale, scale);
  context.strokeStyle = "#a7a6c3";
  context.lineWidth = Math.max(1 / scale, 2);
  for (const edge of doc.edges) {
    const a = active(edge.source), b = active(edge.target);
    if (!a || !b || a.collapsed || !graph.visible.has(a.id) || !graph.visible.has(b.id)) continue;
    if (Math.max(a.x, b.x) < left || Math.min(a.x, b.x) > right ||
        Math.max(a.y, b.y) < top || Math.min(a.y, b.y) > bottom) continue;
    const middle = (a.x + b.x) / 2;
    context.beginPath();
    context.moveTo(a.x, a.y);
    context.bezierCurveTo(middle, a.y, middle, b.y, b.x, b.y);
    context.stroke();
    if (edge.label && scale > .25) {
      context.font = "13px system-ui";
      context.textAlign = "center";
      context.fillStyle = "#505775";
      context.fillText(edge.label, middle, (a.y + b.y) / 2 - 5, 160);
    }
  }
  const painted = new Set();
  for (const id of graph.visible) {
    const node = active(id);
    if (!node || node.x + 105 < left || node.x - 105 > right || node.y + 110 < top || node.y - 110 > bottom) continue;
    if (scale < .22) {
      context.fillStyle = selection.has(id) ? "#6949da" : node.fill;
      context.fillRect(node.x - 92, node.y - 32, 184, 64);
      continue;
    }
    painted.add(id);
    let element = elements.get(id);
    if (!element) {
      element = document.createElement("button");
      element.type = "button";
      element.dataset.id = id;
      elements.set(id, element);
      layer.append(element);
    }
    if (element.topic !== node) {
      element.topic = node;
      element.className = "topic " + node.shape;
      element.style.left = node.x + "px";
      element.style.top = node.y + "px";
      element.style.backgroundColor = node.fill;
      element.style.color = node.color;
      element.setAttribute("aria-label", node.text || "Image topic");
      const label = document.createElement("span");
      label.textContent = node.text || (node.image ? "" : "Untitled topic");
      element.replaceChildren(label);
      if (node.image) {
        const image = document.createElement("img");
        image.alt = "";
        image.draggable = false;
        image.src = node.image;
        element.append(image);
      }
      if (node.collapsed) {
        const marker = document.createElement("small");
        marker.textContent = `+ ${graph.outgoing.get(id)?.length || 0}`;
        element.append(marker);
      }
    }
    element.setAttribute("aria-pressed", selection.has(id));
  }
  for (const [id, element] of elements) {
    if (!painted.has(id)) { element.remove(); elements.delete(id); }
  }
  refreshTools();
}
function refreshTools() {
  const node = graph.index.get(selected);
  for (const id of ["add", "attach", "shape", "fill", "color", "export", "save", "history", "delete-map", "map-options-toggle"]) {
    $(id).disabled = !mapId || switchBusy;
  }
  if (!mapId || switchBusy) closeMapOptions();
  for (const id of ["child", "connect", "toggle-branch"]) $(id).disabled = !node || switchBusy;
  $("toggle-branch").textContent = node?.collapsed ? "Expand" : "Collapse";
  $("connect").setAttribute("aria-pressed", Boolean(connecting));
  $("disconnect").hidden = switchBusy || !canDisconnectSelection();
  $("undo").disabled = !undo.length || switchBusy;
  $("redo").disabled = !redo.length || switchBusy;
}

function newId() {
  // getRandomValues also works on private HTTP origins.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), v => v.toString(16).padStart(2, "0")).join("");
}
function addTopic({parent, text = "New topic", image, edit = false} = {}) {
  if (!mapId || switchBusy) return;
  const anchor = findNode(parent);
  let position = canvasCenter();
  if (anchor) {
    const count = doc.edges.filter(edge => edge.source === parent).length;
    position = {x: anchor.x + 245, y: anchor.y + 85 * count};
  } else {
    while (doc.nodes.some(node => Math.abs(node.x - position.x) < 140 && Math.abs(node.y - position.y) < 65)) {
      position.x += 46;
      position.y += 72;
    }
  }
  for (const axis of ["x", "y"]) position[axis] = Math.max(-1000000, Math.min(1000000, position[axis]));
  const node = {id: newId(), ...position, text, shape: $("shape").value,
                fill: $("fill").value, color: $("color").value};
  if (image) node.image = image;
  const next = {...doc, nodes: [...doc.nodes, node]};
  if (anchor) {
    if (anchor.collapsed) next.nodes = next.nodes.map(item => item.id === parent ? {...item, collapsed: false} : item);
    next.edges = [...doc.edges, {source: parent, target: node.id, label: ""}];
  }
  apply(next);
  select(node.id);
  const px = node.x * camera.scale + camera.x, py = node.y * camera.scale + camera.y;
  if (px < 95 || px > viewport.clientWidth - 95 || py < 45 || py > viewport.clientHeight - 45) {
    camera.x = viewport.clientWidth / 2 - node.x * camera.scale;
    camera.y = viewport.clientHeight / 2 - node.y * camera.scale;
  }
  if (camera.scale < .22) zoom(.65 / camera.scale);
  if (edit) editTopic(node.id);
}
function deleteTopic() {
  if (!selection.size) return;
  const nodes = doc.nodes.filter(node => !selection.has(node.id));
  const edges = doc.edges.filter(edge => !selection.has(edge.source) && !selection.has(edge.target));
  select(null);
  connecting = null;
  apply({...doc, nodes, edges});
}

// Keep existing directions and labels, and expand sources so the requested
// links are visible immediately, just as when adding a branch.
function connectSelection() {
  const ids = [...selection];
  const existing = new Map(doc.edges.map(edge => [`${edge.source}:${edge.target}`, edge]));
  const sources = new Set();
  const edges = [];
  for (let i = 1; i < ids.length; i++) {
    const source = ids[i - 1], target = ids[i];
    const link = existing.get(`${source}:${target}`) || existing.get(`${target}:${source}`);
    sources.add(link?.source ?? source);
    if (!link) edges.push({source, target, label: ""});
  }
  if (doc.edges.length + edges.length > 60000) {
    status("This map already has too many connections to link the selection", true);
    return;
  }
  const expand = doc.nodes.some(node => node.collapsed && sources.has(node.id));
  if (!expand && !edges.length) {
    status("The selected topics are already connected");
    return;
  }
  const nodes = expand ? doc.nodes.map(node => (
    node.collapsed && sources.has(node.id) ? {...node, collapsed: false} : node
  )) : doc.nodes;
  apply({...doc, nodes, edges: [...doc.edges, ...edges]});
}

function isSelectedConnection(edge) {
  return selection.has(edge.source) && selection.has(edge.target);
}

function canDisconnectSelection() {
  return selection.size > 1 && doc.edges.some(isSelectedConnection);
}

function disconnectSelection() {
  // Keep links to topics outside the selection and undo the removal as one edit.
  const edges = doc.edges.filter(edge => !isSelectedConnection(edge));
  if (edges.length !== doc.edges.length) apply({...doc, edges});
}

function editTopic(id) {
  const node = findNode(id);
  if (!node) return;
  editTarget = id;
  editEdge = null;
  $("editor-title").textContent = "Edit topic";
  $("editor-text").maxLength = 10000;
  $("editor-text").value = node.text;
  $("remove-image").hidden = !node.image;
  $("remove-connection").hidden = true;
  $("editor").returnValue = "";
  $("editor").showModal();
  $("editor-text").select();
}
function editConnection(source, target) {
  editTarget = null;
  editEdge = {source, target};
  const edge = doc.edges.find(item => item.source === source && item.target === target);
  $("editor-title").textContent = "Label connection";
  $("editor-text").maxLength = 160;
  $("editor-text").value = edge?.label || "";
  $("remove-image").hidden = true;
  $("remove-connection").hidden = !edge;
  $("editor").returnValue = "";
  $("editor").showModal();
  $("editor-text").focus();
}
$("editor").addEventListener("close", () => {
  if ($("editor").returnValue !== "apply") return;
  const value = $("editor-text").value;
  if (editTarget) replaceNode(editTarget, {text: value});
  if (editEdge) {
    const {source, target} = editEdge;
    const edges = doc.edges.filter(edge => edge.source !== source || edge.target !== target);
    apply({...doc, edges: [...edges, {source, target, label: value.trim()}]});
  }
});
$("remove-connection").onclick = () => {
  if (!editEdge) return;
  const {source, target} = editEdge;
  apply({...doc, edges: doc.edges.filter(edge => edge.source !== source || edge.target !== target)});
  $("editor").close("cancel");
};
$("remove-image").onclick = () => {
  if (editTarget) replaceNode(editTarget, {image: undefined});
  $("remove-image").hidden = true;
};

// Pointer capture keeps dragging smooth when a topic crosses the viewport edge.
viewport.addEventListener("pointerdown", event => {
  if (switchBusy || drag || ![0, 1].includes(event.button)) return;
  const target = event.target.closest(".topic");
  const id = event.button === 0 ? target?.dataset.id : null;
  if (id && connecting) {
    if (id !== connecting) {
      const source = connecting;
      connecting = null;
      editConnection(source, id);
    } else connecting = null;
    repaint();
    return;
  }
  if (id && (event.ctrlKey || event.metaKey || event.shiftKey)) {
    event.preventDefault();
    select(id, true);
    viewport.focus({preventScroll: true});
    return;
  }
  const node = findNode(id);
  if (id) select(id);
  else if (event.button === 0) { select(null); connecting = null; }
  drag = {pointer: event.pointerId, id, x: event.clientX, y: event.clientY,
          start: node ? {x: node.x, y: node.y} : {...camera}, preview: node,
          moved: false};
  (target || viewport).setPointerCapture(event.pointerId);
  viewport.focus({preventScroll: true});
});
viewport.addEventListener("pointermove", event => {
  if (!drag || event.pointerId !== drag.pointer) return;
  const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  drag.moved = true;
  if (drag.id) {
    const clamp = value => Math.min(1000000, Math.max(-1000000, value));
    drag.preview = {...drag.preview, x: clamp(drag.start.x + dx / camera.scale),
                   y: clamp(drag.start.y + dy / camera.scale)};
  } else {
    camera.x = drag.start.x + dx;
    camera.y = drag.start.y + dy;
  }
  repaint();
});
function endDrag(event) {
  if (!drag || event.pointerId !== drag.pointer) return;
  const finished = drag;
  drag = null;
  if (finished.id && finished.moved && event.type === "pointerup") {
    replaceNode(finished.id, {x: finished.preview.x, y: finished.preview.y});
  }
  repaint();
}
viewport.addEventListener("pointerup", endDrag);
viewport.addEventListener("pointercancel", endDrag);
viewport.addEventListener("lostpointercapture", endDrag);
viewport.addEventListener("dblclick", event => {
  const id = event.target.closest(".topic")?.dataset.id || selected;
  if (id) editTopic(id);
});
viewport.addEventListener("wheel", event => {
  event.preventDefault();
  const rect = viewport.getBoundingClientRect();
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1);
  zoom(Math.exp(-Math.max(-200, Math.min(200, delta)) * .0025),
       event.clientX - rect.left, event.clientY - rect.top);
}, {passive: false});
layer.addEventListener("focusin", event => {
  if (event.target.dataset.id && !selection.has(event.target.dataset.id)) select(event.target.dataset.id);
});
new ResizeObserver(repaint).observe(viewport);

// Keep the context actions in the viewport and retain a group when one of its
// topics is right-clicked. Standard buttons provide keyboard navigation.
function showTopicActions(id, x, y) {
  if (!selection.has(id)) select(id);
  connecting = null;
  repaint();
  const multiple = selection.size > 1;
  for (const action of ["topic-edit", "topic-branch", "topic-attach"]) $(action).hidden = multiple;
  $("topic-disconnect").hidden = !canDisconnectSelection();
  $("topic-delete").textContent = multiple ? `Delete ${selection.size} topics` : "Delete topic";
  topicActions.hidden = false;
  topicActions.style.left = Math.max(0, Math.min(x, window.innerWidth - topicActions.offsetWidth)) + "px";
  topicActions.style.top = Math.max(0, Math.min(y, window.innerHeight - topicActions.offsetHeight)) + "px";
  topicActions.querySelector("button:not([hidden])").focus({preventScroll: true});
}
function closeTopicActions(returnFocus = false) {
  topicActions.hidden = true;
  if (returnFocus) viewport.focus({preventScroll: true});
}
viewport.addEventListener("contextmenu", event => {
  const topic = event.target.closest(".topic");
  if (!topic || switchBusy || drag) return;
  event.preventDefault();
  const rect = topic.getBoundingClientRect();
  const keyboard = !event.button;
  showTopicActions(topic.dataset.id, keyboard ? rect.left : event.clientX,
                   keyboard ? rect.bottom : event.clientY);
});
document.addEventListener("pointerdown", event => {
  if (!topicActions.hidden && !topicActions.contains(event.target)) closeTopicActions();
});
// Safari can blur the focused menu item when another button is pressed.
// Keep focus until click runs so focusout cannot hide the action under the pointer.
topicActions.addEventListener("mousedown", event => {
  if (event.button === 0 && event.target.closest("button")) event.preventDefault();
});
topicActions.addEventListener("focusout", event => {
  if (!topicActions.contains(event.relatedTarget)) closeTopicActions();
});
topicActions.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    event.stopPropagation();
    closeTopicActions(true);
  }
});
topicActions.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  closeTopicActions(true);
  if (button.id === "topic-edit") editTopic(selected);
  else if (button.id === "topic-delete") deleteTopic();
  else $(button.dataset.action).click();
});

// ClipboardEvent carries pasted content without browser clipboard permissions.
async function attach(file, map = mapId, target = selected) {
  if (!map || map !== mapId || switchBusy) return;
  if (/^image\/(png|jpeg|gif|webp)$/.test(file.type)) {
    if (file.size > 8 * 1024 * 1024) throw new Error("Use an image smaller than 8 MiB");
    const image = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Could not read image"));
      reader.readAsDataURL(file);
    });
    if (map !== mapId || switchBusy) return;
    if (target && findNode(target)) replaceNode(target, {image});
    else addTopic({text: "", image});
  } else if (file.type === "text/plain" || /\.(txt|md)$/i.test(file.name)) {
    if (file.size > 40000) throw new Error("Use a text file of 10,000 characters or fewer");
    const text = await file.text();
    if (text.length > 10000) throw new Error("Use a text file of 10,000 characters or fewer");
    if (map === mapId && !switchBusy) addTopic({parent: target, text});
  } else throw new Error("Choose a PNG, JPEG, GIF, WebP, or text file");
}
document.addEventListener("paste", event => {
  if (!mapId || switchBusy || event.target.closest("input,textarea,dialog")) return;
  const file = Array.from(event.clipboardData.files)[0];
  const text = event.clipboardData.getData("text/plain");
  if (!file && !text) return;
  event.preventDefault();
  if (file) run(() => attach(file))();
  else if (text.length <= 10000) addTopic({parent: selected, text});
  else status("Paste up to 10,000 characters per topic", true);
});
viewport.addEventListener("dragover", event => {
  if (event.dataTransfer.types.includes("Files")) event.preventDefault();
});
viewport.addEventListener("drop", run(async event => {
  event.preventDefault();
  const file = event.dataTransfer.files[0];
  if (file) await attach(file, mapId, event.target.closest(".topic")?.dataset.id ?? null);
}));

// ResizeObserver redraws the wider canvas with the current map and zoom.
$("sidebar-toggle").onclick = event => {
  const collapsed = document.body.classList.toggle("sidebar-collapsed");
  $("map-sidebar").hidden = collapsed;
  const button = event.currentTarget;
  const label = collapsed ? "Restore sidebar" : "Collapse sidebar";
  button.textContent = collapsed ? "»" : "«";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-expanded", !collapsed);
};

$("new").onclick = run(() => swap(() => create({...empty(), nodes: [{
  id: newId(), x: 0, y: 0, text: "Central topic", fill: "#ded8ff", color: "#172033", shape: "round"
}]})));
$("save").onclick = run(flush);
$("add").onclick = () => addTopic({edit: true});
$("child").onclick = () => addTopic({parent: selected, edit: true});
$("connect").onclick = () => {
  // An existing selection supplies both endpoints. One topic still starts
  // the original two-click workflow for adding or editing a labeled link.
  if (selection.size > 1) {
    connecting = null;
    connectSelection();
    repaint();
    return;
  }
  connecting = connecting ? null : selected;
  status(connecting ? "Select a second topic" : saved === generation ? "Saved" : "Unsaved");
  repaint();
};
$("disconnect").onclick = disconnectSelection;
$("toggle-branch").onclick = () => {
  const node = findNode(selected);
  if (node) replaceNode(node.id, {collapsed: !node.collapsed});
};
$("undo").onclick = () => undoMove(undo, redo);
$("redo").onclick = () => undoMove(redo, undo);
$("fit").onclick = fit;
$("zoom-in").onclick = () => zoom(1.25);
$("zoom-out").onclick = () => zoom(.8);
$("title").onfocus = () => { updateTitle = true; };
$("title").oninput = () => {
  if (!mapId || switchBusy) return;
  const next = {...doc, title: $("title").value};
  if (updateTitle) { apply(next); updateTitle = false; }
  else { doc = next; changed(); }
};
$("shape").onchange = () => {
  if (selected && !switchBusy) replaceNode(selected, {shape: $("shape").value});
};
// Apply a color to every selected topic in a single document revision.
for (const field of ["fill", "color"]) {
  $(field).onchange = () => {
    if (!selection.size || switchBusy) return;
    const value = $(field).value;
    if (!doc.nodes.some(node => selection.has(node.id) && node[field] !== value)) return;
    apply({...doc, nodes: doc.nodes.map(node =>
      selection.has(node.id) ? {...node, [field]: value} : node)});
  };
}
$("attach").onclick = () => $("attachment").click();
$("attachment").onchange = run(async event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (file) await attach(file);
});
$("import").onclick = () => $("json-file").click();
$("json-file").onchange = run(async event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  if (file.size > 48 * 1024 * 1024) throw new Error("JSON files must be smaller than 48 MiB");
  const raw = JSON.parse(await file.text());
  await swap(() => create(raw));
});
$("export").onclick = () => {
  if (!mapId) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], {type: "application/json"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = (doc.title.trim().replace(/[^\p{L}\p{N} _-]/gu, "_").slice(0, 100) || "mindmap") + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
};
// Use regular buttons and Tab navigation. Close the disclosure before running
// an action so dialogs return focus to the header control.
const mapOptions = $("map-options");
const mapOptionsToggle = $("map-options-toggle");
const mapOptionsPanel = $("map-options-panel");
function closeMapOptions(restoreFocus = false) {
  mapOptionsPanel.hidden = true;
  mapOptionsToggle.setAttribute("aria-expanded", "false");
  if (restoreFocus) mapOptionsToggle.focus();
}
mapOptionsToggle.onclick = () => {
  if (!mapOptionsPanel.hidden) {
    closeMapOptions();
    return;
  }
  mapOptionsPanel.hidden = false;
  mapOptionsToggle.setAttribute("aria-expanded", "true");
};
mapOptionsPanel.addEventListener("click", event => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  closeMapOptions(true);
  $(button.dataset.action).click();
});
mapOptions.addEventListener("keydown", event => {
  if (event.key !== "Escape" || mapOptionsPanel.hidden) return;
  event.stopPropagation();
  closeMapOptions(true);
});
mapOptions.addEventListener("focusout", event => {
  if (!mapOptions.contains(event.relatedTarget)) closeMapOptions();
});
document.addEventListener("pointerdown", event => {
  if (!mapOptions.contains(event.target)) closeMapOptions();
});
$("delete-map").onclick = run(() => {
  closeMapOptions(true);
  if (!mapId || !confirm(`Delete “${doc.title}”?`)) return;
  return swap(async () => {
    await api(endpoint(), "DELETE", {revision});
    list = list.filter(item => item.id !== mapId);
    if (list.length) activate(await api("/" + list[0].id));
    else activate({map: empty()});
  });
});

function versionTask(task) {
  return async event => {
    if (event?.type === "submit") event.preventDefault();
    if ($("versions").dataset.busy === "true") return;
    $("versions").dataset.busy = "true";
    try { await task(); }
    catch (error) { $("version-status").textContent = error.message; }
    finally { $("versions").dataset.busy = "false"; }
  };
}
async function versions() {
  const value = await api(endpoint() + "/history");
  $("commits").replaceChildren(...value.commits.map(commit => {
    const row = document.createElement("div");
    row.className = "commit";
    const label = document.createElement("div");
    label.textContent = commit.message;
    const date = document.createElement("small");
    date.textContent = new Date(commit.date).toLocaleString();
    label.append(date);
    const restore = document.createElement("button");
    restore.textContent = "Restore";
    restore.onclick = versionTask(async () => {
      if (!confirm("Restore this version as the current map?")) return;
      await flush();
      const old = await api(endpoint() + "/restore", "POST", {commit: commit.id});
      apply(old);
      await flush();
      $("versions").close();
      fit();
    });
    row.append(label, restore);
    return row;
  }));
  if (!value.commits.length) $("commits").textContent = "No saved versions yet.";
}
$("history").onclick = versionTask(async () => {
  $("version-status").textContent = "";
  $("versions").showModal();
  await versions();
});
$("close-history").onclick = () => {
  if ($("versions").dataset.busy !== "true") $("versions").close();
};
$("versions").addEventListener("cancel", event => {
  if ($("versions").dataset.busy === "true") event.preventDefault();
});
$("snapshot-form").onsubmit = versionTask(async () => {
  await flush();
  const result = await api(endpoint() + "/snapshot", "POST", {message: $("message").value});
  $("message").value = "";
  $("version-status").textContent = result.message;
  await versions();
});
$("push").onclick = versionTask(async () => {
  if (!confirm("Push all saved versions to the configured Git repository?")) return;
  $("version-status").textContent = "Pushing…";
  const result = await api(endpoint() + "/push", "POST", {});
  $("version-status").textContent = result.message;
});
document.addEventListener("keydown", event => {
  if (!mapId || switchBusy || !topicActions.hidden || document.querySelector("dialog[open]")) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    run(flush)();
    return;
  }
  if (event.target.closest("input,textarea,select")) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
    event.preventDefault();
    if (event.shiftKey) undoMove(redo, undo);
    else undoMove(undo, redo);
  } else if (event.key === "Insert") {
    event.preventDefault();
    addTopic({edit: true});
  } else if (event.key === "Tab" && !event.shiftKey && selected && event.target === viewport) {
    event.preventDefault();
    addTopic({parent: selected, edit: true});
  } else if (event.key === "Enter" && selected && viewport.contains(event.target)) {
    event.preventDefault();
    editTopic(selected);
  } else if (event.key === "Delete" && viewport.contains(event.target)) deleteTopic();
  else if (event.key === "Escape") { connecting = null; select(null); }
});
run(async () => {
  const initial = await api();
  list = initial.maps;
  $("push").hidden = !initial.remote;
  if (list.length) await open(list[0].id);
  else activate({map: empty()});
})();
