import "./styles.css";
import { TARGET_INVERTED, TARGET_ORIGINAL, VISIBILITY_BOTH, VISIBILITY_NONE, nextVisibility, normalizeTarget, normalizeVisibility, targetName, visibilityAllows, visibilityMode } from "./layer-state.js";
import { extractQrMatrix, projectFromExtraction } from "./qr/extract.js";
import { exportProjectJson, exportPng, exportSvg, prepareSharePayload } from "./qr/exporters.js";
import { findQrCode } from "./qr/scan.js";
import { invertProjectPolarity } from "./project.js";
import { loadEmbedSourceThumbnailSetting, loadLastProject, removeSavedProjectThumbnail, saveEmbedSourceThumbnailSetting, saveLastProject } from "./storage.js";
import { invertedAltText, clearBlueskySession, inputAltText, layersAltText, loadBlueskySession, loginBluesky, originalAltText, postQrxelToBluesky, shareCaption as blueskyCaption } from "./bluesky.js";
import { deserializeProject } from "./project-codec.js";
import { generateUlid, isUlid } from "./ulid.js";

const palette = [
  { id: "ice", name: "Ice", color: "#3dbed2" },
  { id: "mint", name: "Mint", color: "#40c3ae" },
  { id: "sprout", name: "Sprout", color: "#5ac577" },
  { id: "grain", name: "Grain", color: "#cca737" },
  { id: "peach", name: "Peach", color: "#ea9549" },
  { id: "rose", name: "Rose", color: "#f481a8" },
  { id: "violet", name: "Violet", color: "#b996f5" },
  { id: "frost", name: "Frost", color: "#8fa8f3" }
];
const baseInk = "#17172f";
const basePaper = "#fff8e8";
const previewBackground = "#080913";
const initialLayerTargets = Object.fromEntries(palette.map((item) => [item.color, TARGET_ORIGINAL]));

const html = `
  <main class="app">
    <header class="topbar">
      <div>
        <p class="brand">quirky qr-code pixel art</p>
        <h1>qrxel</h1>
      </div>
      <div class="top-actions">
        <button class="icon-button" data-action="save" title="Save" aria-label="Save">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h12l2 2v14H5z"/><path d="M8 4v6h8V4"/><path d="M8 20v-7h8v7"/></svg>
        </button>
        <button class="icon-button" data-action="open-project" title="Open project" aria-label="Open project">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19V5h6l2 2h8v12z"/><path d="M4 10h16"/></svg>
        </button>
        <button class="icon-button" data-action="settings" title="Settings" aria-label="Settings" aria-haspopup="dialog">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8z"/><path d="M12 2v3"/><path d="M12 19v3"/><path d="M4.9 4.9l2.1 2.1"/><path d="M17 17l2.1 2.1"/><path d="M2 12h3"/><path d="M19 12h3"/><path d="M4.9 19.1l2.1-2.1"/><path d="M17 7l2.1-2.1"/></svg>
        </button>
      </div>
    </header>

    <section class="scanner" aria-label="Import">
      <div class="capture-actions">
        <button class="primary" data-action="upload">Take Photo / Upload</button>
      </div>
    </section>

    <section class="workspace" aria-label="Editor">
      <div class="canvas-shell">
        <canvas id="qrCanvas"></canvas>
        <div class="empty-state" id="emptyState">Take a photo or upload a QR code</div>
        <div class="loading-overlay" id="loadingOverlay" hidden role="status" aria-live="polite">
          <div class="loading-card">
            <div class="loading-pixels" aria-hidden="true">
              <span></span><span></span><span></span>
            </div>
            <p id="loadingText">Processing image...</p>
          </div>
        </div>
        <div class="canvas-tools" aria-label="Canvas view tools">
          <button class="canvas-tool" data-action="zoom-out" title="Zoom out" aria-label="Zoom out" disabled>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>
          </button>
          <button class="canvas-tool" data-action="fit-view" title="Fit view" aria-label="Fit view" disabled>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9V5h4"/><path d="M15 5h4v4"/><path d="M19 15v4h-4"/><path d="M9 19H5v-4"/></svg>
          </button>
          <button class="canvas-tool" data-action="zoom-in" title="Zoom in" aria-label="Zoom in" disabled>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>
          </button>
          <button class="canvas-tool" data-action="pan-mode" title="Move canvas" aria-label="Move canvas" aria-pressed="false" disabled>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18"/><path d="M3 12h18"/><path d="M12 3l-3 3"/><path d="M12 3l3 3"/><path d="M12 21l-3-3"/><path d="M12 21l3-3"/><path d="M3 12l3-3"/><path d="M3 12l3 3"/><path d="M21 12l-3-3"/><path d="M21 12l-3 3"/></svg>
          </button>
          <button class="canvas-tool" data-action="marker-mode" title="Add marker" aria-label="Add marker" aria-pressed="false" disabled>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h9l5 5v9H5z"/><path d="M14 5v5h5"/><path d="M8 15h8"/></svg>
          </button>
        </div>
      </div>
      <div class="status-strip">
        <span id="matrixStat">No matrix</span>
        <span id="decodeStat">Local only</span>
      </div>
    </section>

    <nav class="bottom-panel" aria-label="Tools">
      <div class="palette" id="palette"></div>
      <div class="layers" id="layers" aria-label="Color layers"></div>
      <div class="tool-row">
        <button data-action="invert" disabled>Invert</button>
        <button data-action="undo" disabled>Undo</button>
        <button data-action="reset" disabled>Reset</button>
        <button data-action="toggle-markers" disabled>Markers</button>
      </div>
      <div class="export-row">
        <button class="primary" data-action="bsky-post" disabled>Post</button>
        <button data-action="export-svg" disabled>SVG</button>
        <button data-action="export-png" disabled>PNG</button>
        <button data-action="export-project" disabled>Project</button>
      </div>
      <p class="status" id="statusText">Ready.</p>
    </nav>

    <div class="settings-overlay" id="settingsOverlay" hidden role="dialog" aria-modal="true" aria-label="Settings">
      <section class="settings-panel">
        <div class="settings-head">
          <h2>Settings</h2>
          <button class="icon-button" data-action="close-settings" title="Close settings" aria-label="Close settings">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12"/><path d="M18 6L6 18"/></svg>
          </button>
        </div>
        <div class="privacy-panel" aria-label="Privacy">
          <p class="settings-label">Privacy</p>
          <label class="settings-toggle">
            <input id="embedSourceThumbnail" type="checkbox">
            <span>Embed source thumbnail in projects</span>
          </label>
        </div>
        <div class="project-panel" aria-label="Project">
          <p class="settings-label">Project</p>
          <input id="projectName" type="text" maxlength="80" placeholder="project name" aria-label="Project name">
        </div>
        <div class="bluesky-panel" aria-label="Bluesky">
          <p class="settings-label">Bluesky</p>
        <input id="bskyHandle" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="handle.bsky.social" aria-label="Bluesky handle">
        <input id="bskyPassword" type="password" autocomplete="current-password" placeholder="app password" aria-label="Bluesky app password">
        <textarea id="bskyCaption" rows="2" maxlength="300" aria-label="Bluesky post text"></textarea>
        <div class="bluesky-actions">
          <button data-action="bsky-login">Connect</button>
          <button data-action="bsky-forget" disabled>Forget</button>
          <a class="hash-link" href="https://bsky.app/search?q=%23qrxel" target="_blank" rel="noreferrer">See #qrxel</a>
        </div>
      </div>
      </section>
    </div>

    <div class="post-preview-overlay" id="postPreviewOverlay" hidden role="dialog" aria-modal="true" aria-label="Post preview">
      <section class="post-preview-panel">
        <div class="settings-head">
          <h2>Post Preview</h2>
          <button class="icon-button" data-action="close-post-preview" title="Close preview" aria-label="Close preview">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12"/><path d="M18 6L6 18"/></svg>
          </button>
        </div>
        <p class="post-preview-text" id="postPreviewText"></p>
        <div class="post-preview-images">
          <figure>
            <img id="postPreviewArt" alt="">
            <figcaption>Original</figcaption>
          </figure>
          <figure>
            <img id="postPreviewInverted" alt="">
            <figcaption>Inverted</figcaption>
          </figure>
          <figure>
            <img id="postPreviewLayers" alt="">
            <figcaption>Layers</figcaption>
          </figure>
          <figure>
            <img id="postPreviewInput" alt="">
            <figcaption>Source</figcaption>
          </figure>
        </div>
        <div class="post-preview-alt">
          <p><strong>Original alt</strong><span id="postPreviewArtAlt"></span></p>
          <p><strong>Inverted alt</strong><span id="postPreviewInvertedAlt"></span></p>
          <p><strong>Layers alt</strong><span id="postPreviewLayersAlt"></span></p>
          <p><strong>Source alt</strong><span id="postPreviewInputAlt"></span></p>
        </div>
        <div class="post-preview-actions">
          <button data-action="close-post-preview">Cancel</button>
          <button class="primary" data-action="confirm-bsky-post">Post</button>
        </div>
      </section>
    </div>

    <input id="imageInput" type="file" accept="image/*,.heic,.heif" hidden>
    <canvas id="sourceCanvas" hidden></canvas>
    <input id="projectInput" type="file" accept="application/json,.json" hidden>
  </main>
`;

document.querySelector("#app").innerHTML = html;

const els = {
  sourceCanvas: document.querySelector("#sourceCanvas"),
  qrCanvas: document.querySelector("#qrCanvas"),
  emptyState: document.querySelector("#emptyState"),
  loadingOverlay: document.querySelector("#loadingOverlay"),
  loadingText: document.querySelector("#loadingText"),
  matrixStat: document.querySelector("#matrixStat"),
  decodeStat: document.querySelector("#decodeStat"),
  statusText: document.querySelector("#statusText"),
  imageInput: document.querySelector("#imageInput"),
  projectInput: document.querySelector("#projectInput"),
  palette: document.querySelector("#palette"),
  layers: document.querySelector("#layers"),
  canvasTools: document.querySelector(".canvas-tools"),
  invertButton: document.querySelector('[data-action="invert"]'),
  zoomOutButton: document.querySelector('[data-action="zoom-out"]'),
  fitViewButton: document.querySelector('[data-action="fit-view"]'),
  zoomInButton: document.querySelector('[data-action="zoom-in"]'),
  panModeButton: document.querySelector('[data-action="pan-mode"]'),
  markerModeButton: document.querySelector('[data-action="marker-mode"]'),
  undoButton: document.querySelector('[data-action="undo"]'),
  resetButton: document.querySelector('[data-action="reset"]'),
  toggleMarkersButton: document.querySelector('[data-action="toggle-markers"]'),
  exportSvgButton: document.querySelector('[data-action="export-svg"]'),
  exportPngButton: document.querySelector('[data-action="export-png"]'),
  exportProjectButton: document.querySelector('[data-action="export-project"]'),
  saveButton: document.querySelector('[data-action="save"]'),
  settingsButton: document.querySelector('[data-action="settings"]'),
  closeSettingsButton: document.querySelector('[data-action="close-settings"]'),
  settingsOverlay: document.querySelector("#settingsOverlay"),
  bskyHandle: document.querySelector("#bskyHandle"),
  bskyPassword: document.querySelector("#bskyPassword"),
  bskyCaption: document.querySelector("#bskyCaption"),
  projectName: document.querySelector("#projectName"),
  embedSourceThumbnail: document.querySelector("#embedSourceThumbnail"),
  bskyLoginButton: document.querySelector('[data-action="bsky-login"]'),
  bskyPostButton: document.querySelector('[data-action="bsky-post"]'),
  bskyForgetButton: document.querySelector('[data-action="bsky-forget"]'),
  postPreviewOverlay: document.querySelector("#postPreviewOverlay"),
  postPreviewText: document.querySelector("#postPreviewText"),
  postPreviewInput: document.querySelector("#postPreviewInput"),
  postPreviewArt: document.querySelector("#postPreviewArt"),
  postPreviewInverted: document.querySelector("#postPreviewInverted"),
  postPreviewLayers: document.querySelector("#postPreviewLayers"),
  postPreviewInputAlt: document.querySelector("#postPreviewInputAlt"),
  postPreviewArtAlt: document.querySelector("#postPreviewArtAlt"),
  postPreviewInvertedAlt: document.querySelector("#postPreviewInvertedAlt"),
  postPreviewLayersAlt: document.querySelector("#postPreviewLayersAlt"),
  confirmBskyPostButton: document.querySelector('[data-action="confirm-bsky-post"]')
};

const sourceCtx = els.sourceCanvas.getContext("2d", { willReadFrequently: true });
const qrCtx = els.qrCanvas.getContext("2d", { alpha: false });

const state = {
  project: null,
  activeColor: palette[0].color,
  undoStack: [],
  painting: false,
  didPaint: false,
  pointers: new Map(),
  view: { scale: 1, x: 0, y: 0 },
  gesture: null,
  layerTargets: { ...initialLayerTargets },
  activeTool: "paint",
  panMode: false,
  markerMode: false,
  panning: false,
  panStart: null,
  pendingPaint: null,
  pendingMarker: null,
  loading: false,
  sharePayload: null,
  shareToken: 0,
  sharePreparing: false,
  sharePrepareTimer: 0,
  bskySession: loadBlueskySession(),
  embedSourceThumbnail: loadEmbedSourceThumbnailSetting(),
  postPreviewPayload: null,
  postPreviewUrls: []
};

const paintDragThreshold = 8;

function setStatus(message) {
  els.statusText.textContent = message;
}

async function setLoading(message = "") {
  state.loading = Boolean(message);
  els.loadingText.textContent = message || "Processing image...";
  els.loadingOverlay.hidden = !state.loading;
  if (message) {
    setStatus(message);
    await new Promise(requestAnimationFrame);
  }
}

function invalidateSharePayload() {
  state.sharePayload = null;
  state.shareToken += 1;
  scheduleSharePayload();
}

function scheduleSharePayload() {
  window.clearTimeout(state.sharePrepareTimer);
  if (!hasProject()) {
    state.sharePreparing = false;
    return;
  }
  const token = state.shareToken;
  state.sharePreparing = true;
  state.sharePrepareTimer = window.setTimeout(async () => {
    try {
      const payload = await prepareSharePayload(state.project);
      if (token !== state.shareToken) return;
      state.sharePayload = payload.status === "ready" ? payload : null;
      state.sharePreparing = false;
      updateUi();
    } catch {
      if (token !== state.shareToken) return;
      state.sharePayload = null;
      state.sharePreparing = false;
      updateUi();
    }
  }, 80);
}

function hasProject() {
  return Boolean(state.project?.matrix?.length);
}

function cloneLayer(layer) {
  return layer.map((row) => row.slice());
}

function cloneColorLayers(colorLayers) {
  return Object.fromEntries(Object.entries(colorLayers).map(([color, layer]) => [color, cloneLayer(layer)]));
}

function cloneVisibleLayers(visibleLayers = {}) {
  return Object.fromEntries(Object.entries(visibleLayers).map(([color, value]) => [
    color,
    normalizeVisibility(value)
  ]));
}

function cloneMarkers(markers = []) {
  return markers.map((marker) => ({ ...marker }));
}

function defaultBackgroundColor(project = state.project, inverted = Boolean(project?.sourceInverted)) {
  return inverted ? baseInk : basePaper;
}

function defaultBaseColor(project = state.project) {
  return project?.sourceInverted ? basePaper : baseInk;
}

function emptyLayer(dim) {
  return Array.from({ length: dim }, () => Array.from({ length: dim }, () => false));
}

function defaultColorLayers(project) {
  const dim = project.matrix.length;
  return Object.fromEntries(paletteColors().map((color) => [color, emptyLayer(dim)]));
}

function defaultLayerTargets() {
  return Object.fromEntries(paletteColors().map((color) => [color, TARGET_ORIGINAL]));
}

function defaultVisibleLayers() {
  return Object.fromEntries(paletteColors().map((color) => [color, VISIBILITY_BOTH]));
}

function paletteColors() {
  return palette.map((item) => item.color);
}

function ensureProjectLayers(project) {
  project.version = 6;
  project.id = project.id || generateUlid();
  project.name = String(project.name || "").trim().slice(0, 80);
  project.sourceInverted = Boolean(project.sourceInverted);
  project.baseLayer = normalizeLayer(project.baseLayer, project.matrix.length);
  if (project.baseVisible == null) project.baseVisible = true;
  if (project.markersVisible == null) project.markersVisible = true;
  project.colorLayers = normalizeProjectColorLayers(project);
  project.layerTargets = normalizeLayerTargets(project.layerTargets);
  project.markers = normalizeMarkers(project.markers, project.matrix.length);
  project.visibleLayers = normalizeVisibleLayers(project.visibleLayers);
}

function normalizeMarkers(markers, dim) {
  if (!Array.isArray(markers)) return [];
  const fallbackColor = paletteColors()[0];
  return markers
    .map((marker) => ({
      id: isUlid(marker.id) ? marker.id : generateUlid(),
      x: Math.round(Number(marker.x)),
      y: Math.round(Number(marker.y)),
      label: String(marker.label || "").trim().slice(0, 48),
      color: paletteColors().includes(marker.color) ? marker.color : fallbackColor,
      target: normalizeTarget(marker.target)
    }))
    .filter((marker) => marker.label && marker.x >= 0 && marker.y >= 0 && marker.x < dim && marker.y < dim);
}

function normalizeProjectColorLayers(project) {
  const dim = project.matrix.length;
  const layers = defaultColorLayers(project);
  for (const [color, value] of Object.entries(project.colorLayers || {})) {
    if (!paletteColors().includes(color)) continue;
    layers[color] = normalizeLayer(value, dim);
  }
  return layers;
}

function normalizeVisibleLayers(visibleLayers = {}) {
  return {
    ...defaultVisibleLayers(),
    ...Object.fromEntries(paletteColors().map((color) => {
      const value = visibleLayers[color];
      return [color, normalizeVisibility(value)];
    }))
  };
}

function normalizeLayerTargets(layerTargets = {}) {
  return Object.fromEntries(paletteColors().map((color) => [
    color,
    normalizeTarget(layerTargets[color])
  ]));
}

function normalizeLayer(layer, dim) {
  const normalized = emptyLayer(dim);
  for (let y = 0; y < dim; y += 1) {
    for (let x = 0; x < dim; x += 1) {
      normalized[y][x] = Boolean(layer?.[y]?.[x]);
    }
  }
  return normalized;
}

function isLayerVisible(color, target = layerTarget(color)) {
  if (!state.project?.visibleLayers) return true;
  const value = state.project.visibleLayers[color];
  return visibilityAllows(value, target);
}

function isColorLayerVisible(color) {
  return normalizeVisibility(state.project?.visibleLayers?.[color]) !== VISIBILITY_NONE;
}

function isBaseVisible() {
  return state.project?.baseVisible !== false;
}

function markersVisible() {
  return state.project?.markersVisible !== false;
}

function setProject(project, message = "QR imported.") {
  ensureProjectLayers(project);
  state.layerTargets = { ...project.layerTargets };
  state.project = project;
  state.undoStack = [];
  state.painting = false;
  state.panning = false;
  state.panMode = false;
  state.markerMode = false;
  state.pendingPaint = null;
  state.pendingMarker = null;
  invalidateSharePayload();
  resetView();
  drawQr();
  updateUi();
  setStatus(message);
}

function updateUi() {
  const ready = hasProject();
  els.emptyState.hidden = ready;
  els.canvasTools.hidden = !ready;
  els.matrixStat.textContent = ready ? `${state.project.matrix.length} x ${state.project.matrix.length}` : "No matrix";
  els.decodeStat.textContent = ready ? `${state.project.sourceInverted ? "Inverted" : "Standard"}${state.project.decodedText ? " / decoded" : ""}` : "Local only";
  els.zoomOutButton.disabled = !ready || state.view.scale <= 1;
  els.fitViewButton.disabled = !ready;
  els.zoomInButton.disabled = !ready || state.view.scale >= 8;
  els.panModeButton.disabled = !ready;
  els.panModeButton.classList.toggle("active", ready && state.panMode);
  els.panModeButton.setAttribute("aria-pressed", ready && state.panMode ? "true" : "false");
  els.markerModeButton.disabled = !ready;
  els.markerModeButton.classList.toggle("active", ready && state.markerMode);
  els.markerModeButton.setAttribute("aria-pressed", ready && state.markerMode ? "true" : "false");
  els.undoButton.disabled = !state.undoStack.length;
  els.resetButton.disabled = !ready;
  els.toggleMarkersButton.disabled = !ready;
  els.toggleMarkersButton.classList.toggle("is-off", ready && !markersVisible());
  els.toggleMarkersButton.textContent = markersVisible() ? "Markers" : "Markers off";
  els.invertButton.disabled = !ready;
  els.exportSvgButton.disabled = !ready;
  els.exportPngButton.disabled = !ready;
  els.exportProjectButton.disabled = !ready;
  els.saveButton.disabled = !ready;
  els.embedSourceThumbnail.checked = state.embedSourceThumbnail;
  els.bskyPostButton.disabled = !ready;
  els.bskyForgetButton.disabled = !state.bskySession;
  els.bskyLoginButton.textContent = state.bskySession ? "Connected" : "Connect";
  els.bskyHandle.value = state.bskySession?.handle || els.bskyHandle.value;
  els.projectName.disabled = !ready;
  if (document.activeElement !== els.projectName) els.projectName.value = ready ? state.project.name || "" : "";
  renderLayers();
  updatePaletteState();
}

function renderPalette() {
  els.palette.innerHTML = "";
  const eraser = document.createElement("button");
  eraser.className = "swatch eraser-swatch";
  eraser.type = "button";
  eraser.title = "Eraser";
  eraser.setAttribute("aria-label", "Eraser");
  eraser.dataset.tool = "erase";
  eraser.addEventListener("click", () => selectTool("erase"));
  els.palette.append(eraser);

  for (const item of palette) {
    const button = document.createElement("button");
    button.className = "swatch";
    button.type = "button";
    button.title = item.name;
    button.setAttribute("aria-label", item.name);
    button.dataset.color = item.color;
    button.dataset.target = layerTarget(item.color);
    button.style.setProperty("--swatch", item.color);
    button.classList.toggle("active", item.color === state.activeColor);
    button.classList.toggle("target-white", layerTarget(item.color) === TARGET_ORIGINAL);
    button.addEventListener("click", () => selectColor(item.color));
    els.palette.append(button);
  }

  updatePaletteState();
}

function renderLayers() {
  els.layers.innerHTML = "";
  const base = document.createElement("button");
  base.className = "layer-chip base-layer-chip";
  base.type = "button";
  base.title = `${isBaseVisible() ? "Hide" : "Show"} base layer`;
  base.setAttribute("aria-label", `${isBaseVisible() ? "Hide" : "Show"} base layer`);
  base.disabled = !hasProject();
  base.classList.toggle("is-hidden", hasProject() && !isBaseVisible());
  base.addEventListener("click", toggleBaseLayer);
  els.layers.append(base);

  for (const item of palette) {
    els.layers.append(layerButton(item));
  }
}

function layerButton(item) {
  const mode = layerVisibilityMode(item.color);
  const button = document.createElement("button");
  button.className = "layer-chip";
  button.type = "button";
  button.title = `${item.name} visibility: ${mode}`;
  button.setAttribute("aria-label", `${item.name} visibility: ${mode}`);
  button.dataset.color = item.color;
  button.dataset.mode = mode;
  button.style.setProperty("--swatch", item.color);
  button.disabled = !hasProject();
  button.classList.toggle("is-hidden", hasProject() && mode === "none");
  button.addEventListener("click", () => toggleLayer(item.color));
  return button;
}

function selectColor(color) {
  if (state.activeTool === "paint" && state.activeColor === color) {
    toggleLayerTarget(color);
    return;
  }
  state.activeColor = color;
  state.activeTool = "paint";
  cancelPendingPaint();
  cancelPendingMarker();
  state.panMode = false;
  state.markerMode = false;
  updatePaletteState();
  updateUi();
  if (hasProject()) setStatus(`${palette.find((item) => item.color === color)?.name || "Color"} selected.`);
}

function selectTool(tool) {
  state.activeTool = tool;
  cancelPendingPaint();
  cancelPendingMarker();
  state.panMode = false;
  state.markerMode = false;
  updatePaletteState();
  updateUi();
  if (hasProject()) setStatus("Eraser selected.");
}

function updatePaletteState() {
  document.querySelectorAll(".swatch").forEach((swatch) => {
    const selectedColor = state.activeTool === "paint" && swatch.dataset.color === state.activeColor;
    const selectedTool = swatch.dataset.tool && swatch.dataset.tool === state.activeTool;
    swatch.classList.toggle("active", Boolean(selectedColor || selectedTool));
    if (swatch.dataset.color) {
      swatch.dataset.target = layerTarget(swatch.dataset.color);
      swatch.classList.toggle("target-white", layerTarget(swatch.dataset.color) === TARGET_ORIGINAL);
    }
  });
}

function layerTarget(color) {
  return normalizeTarget(state.project?.layerTargets?.[color] || state.layerTargets[color]);
}

function toggleLayerTarget(color) {
  const nextTarget = layerTarget(color) === TARGET_ORIGINAL ? TARGET_INVERTED : TARGET_ORIGINAL;
  state.layerTargets[color] = nextTarget;
  if (hasProject()) {
    ensureProjectLayers(state.project);
    state.project.layerTargets[color] = nextTarget;
    state.project.savedAt = new Date().toISOString();
  }
  invalidateSharePayload();
  updatePaletteState();
  setStatus(`${palette.find((item) => item.color === color)?.name || "Color"} affects ${targetName(nextTarget)} pixels.`);
}

function layerVisibilityMode(color) {
  return visibilityMode(state.project?.visibleLayers?.[color]);
}

function nextLayerVisibility(value) {
  const next = nextVisibility(value);
  return { mode: visibilityMode(next), value: next };
}

function toggleLayer(color) {
  if (!hasProject()) return;
  ensureProjectLayers(state.project);
  const next = nextLayerVisibility(state.project.visibleLayers[color]);
  state.project.visibleLayers[color] = next.value;
  state.project.savedAt = new Date().toISOString();
  invalidateSharePayload();
  drawQr();
  renderLayers();
  setStatus(`${palette.find((item) => item.color === color)?.name || "Color"} shows ${next.mode} edits.`);
}

function toggleBaseLayer() {
  if (!hasProject()) return;
  state.project.baseVisible = !isBaseVisible();
  state.project.savedAt = new Date().toISOString();
  invalidateSharePayload();
  drawQr();
  renderLayers();
}

function resizeCanvas() {
  const rect = els.qrCanvas.getBoundingClientRect();
  const ratio = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
  const size = Math.max(320, Math.floor(Math.min(rect.width, rect.height) * ratio));
  if (els.qrCanvas.width !== size || els.qrCanvas.height !== size) {
    els.qrCanvas.width = size;
    els.qrCanvas.height = size;
    state.view = clampView(state.view);
    drawQr();
  }
}

function resetView() {
  applyView(1, 0, 0);
  state.panMode = false;
}

function baseRect() {
  const size = els.qrCanvas.width;
  const padding = Math.max(18, Math.floor(size * 0.035));
  const side = size - padding * 2;
  return { x: padding, y: padding, side };
}

function transformedRect() {
  const rect = baseRect();
  return {
    x: rect.x * state.view.scale + state.view.x,
    y: rect.y * state.view.scale + state.view.y,
    side: rect.side * state.view.scale
  };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function clampView(view) {
  const base = baseRect();
  const padding = Math.max(12, els.qrCanvas.width * 0.08);
  const side = base.side * view.scale;
  const minX = els.qrCanvas.width - padding - (base.x * view.scale + side);
  const maxX = padding - base.x * view.scale;
  const minY = els.qrCanvas.height - padding - (base.y * view.scale + side);
  const maxY = padding - base.y * view.scale;

  return {
    scale: view.scale,
    x: side <= els.qrCanvas.width - padding * 2 ? 0 : clamp(view.x, minX, maxX),
    y: side <= els.qrCanvas.height - padding * 2 ? 0 : clamp(view.y, minY, maxY)
  };
}

function applyView(scale, x = state.view.x, y = state.view.y) {
  state.view = clampView({ scale: clamp(scale, 1, 8), x, y });
}

function zoomAt(factor, center = { x: els.qrCanvas.width / 2, y: els.qrCanvas.height / 2 }) {
  if (!hasProject()) return;
  const previous = state.view;
  const nextScale = clamp(previous.scale * factor, 1, 8);
  const ratio = nextScale / previous.scale;
  applyView(
    nextScale,
    center.x - (center.x - previous.x) * ratio,
    center.y - (center.y - previous.y) * ratio
  );
  drawQr();
  updateUi();
}

function drawQr() {
  const size = els.qrCanvas.width || 900;
  qrCtx.fillStyle = "#111224";
  qrCtx.fillRect(0, 0, size, size);

  if (!hasProject()) return;

  const matrix = state.project.matrix;
  const dim = matrix.length;
  const quiet = state.project.quietZone;
  const total = dim + quiet * 2;
  const rect = transformedRect();
  const cell = rect.side / total;

  qrCtx.save();
  const backgroundColor = isBaseVisible() ? state.project.backgroundColor : previewBackground;
  qrCtx.fillStyle = backgroundColor;
  qrCtx.fillRect(rect.x, rect.y, rect.side, rect.side);

  if (isBaseVisible()) {
    drawLayer(state.project.baseColor, state.project.baseLayer, dim, quiet, cell, rect);
  }

  for (const color of orderedLayerColors()) {
    const layer = state.project.colorLayers[color];
    if (!layer) continue;
    drawLayer(color, layer, dim, quiet, cell, rect, backgroundColor, true);
  }

  if (isBaseVisible() && cell >= 7) {
    qrCtx.strokeStyle = state.project.sourceInverted ? "rgba(255, 248, 232, 0.14)" : "rgba(23, 23, 47, 0.12)";
    qrCtx.lineWidth = Math.max(1, 1 / state.view.scale);
    qrCtx.beginPath();
    const start = rect.x + quiet * cell;
    const end = rect.x + (quiet + dim) * cell;
    const top = rect.y + quiet * cell;
    const bottom = rect.y + (quiet + dim) * cell;
    for (let i = 0; i <= dim; i += 1) {
      const px = rect.x + (quiet + i) * cell;
      const py = rect.y + (quiet + i) * cell;
      qrCtx.moveTo(px, top);
      qrCtx.lineTo(px, bottom);
      qrCtx.moveTo(start, py);
      qrCtx.lineTo(end, py);
    }
    qrCtx.stroke();
  }

  drawMarkers(rect, quiet, cell);
  qrCtx.restore();
}

function drawLayer(color, layer, dim, quiet, cell, rect, backgroundColor = state.project.backgroundColor, respectTargetVisibility = false) {
  if (!color || !layer || color.toLowerCase() === backgroundColor.toLowerCase()) return;
  qrCtx.fillStyle = color;
  for (let y = 0; y < dim; y += 1) {
    for (let x = 0; x < dim; x += 1) {
      const target = cellVisualTarget({ x, y });
      if (layer[y]?.[x] && (!respectTargetVisibility || isLayerVisible(color, target))) {
        qrCtx.fillRect(rect.x + (x + quiet) * cell, rect.y + (y + quiet) * cell, Math.ceil(cell), Math.ceil(cell));
      }
    }
  }
}

function orderedLayerColors() {
  return paletteColors();
}

function drawMarkers(rect, quiet, cell) {
  const markers = visibleMarkers();
  if (!markers.length) return;
  const total = state.project.matrix.length + quiet * 2;
  const fontSize = clamp(Math.round(cell * 1.4), 13, 22);
  const backgroundColor = isBaseVisible() ? state.project.backgroundColor : previewBackground;
  qrCtx.save();
  qrCtx.font = `900 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  qrCtx.textBaseline = "middle";
  qrCtx.lineJoin = "miter";
  qrCtx.lineCap = "square";

  for (const marker of markers) {
    const theme = markerTheme(backgroundColor, marker.color);
    const geometry = markerGeometry(marker, total, quiet, cell);
    const anchorX = rect.x + geometry.anchorX;
    const anchorY = rect.y + geometry.anchorY;
    const labelX = rect.x + geometry.labelX;
    const labelY = rect.y + geometry.labelY;
    const metrics = qrCtx.measureText(marker.label);
    const paddingX = Math.max(5, fontSize * 0.45);
    const paddingY = Math.max(4, fontSize * 0.3);
    const boxX = labelX - paddingX;
    const boxY = labelY - fontSize * 0.5 - paddingY;
    const boxW = metrics.width + paddingX * 2;
    const boxH = fontSize + paddingY * 2;

    qrCtx.strokeStyle = theme.line;
    qrCtx.lineWidth = Math.max(2, cell * 0.12);
    qrCtx.beginPath();
    qrCtx.moveTo(anchorX, anchorY);
    qrCtx.lineTo(boxX, labelY);
    qrCtx.stroke();

    qrCtx.fillStyle = theme.boxFill;
    qrCtx.fillRect(boxX, boxY, boxW, boxH);
    qrCtx.strokeRect(boxX, boxY, boxW, boxH);
    qrCtx.fillStyle = theme.text;
    qrCtx.fillText(marker.label, labelX, labelY);

    const dot = Math.max(4, cell * 0.26);
    qrCtx.fillStyle = marker.color;
    qrCtx.fillRect(anchorX - dot / 2, anchorY - dot / 2, dot, dot);
    qrCtx.strokeStyle = theme.dotStroke;
    qrCtx.lineWidth = Math.max(1, dot * 0.2);
    qrCtx.strokeRect(anchorX - dot / 2, anchorY - dot / 2, dot, dot);
  }
  qrCtx.restore();
}

function visibleMarkers() {
  if (!markersVisible()) return [];
  return (state.project.markers || []).filter((marker) => isLayerVisible(marker.color, marker.target));
}

function markerTheme(backgroundColor, layerColor) {
  const light = colorLuminance(backgroundColor) > 0.72;
  const layerLine = readableLayerLine(layerColor, backgroundColor);
  return light
    ? { line: layerLine, boxFill: "#fff8e8", text: "#080913", dotStroke: "#080913" }
    : { line: layerLine, boxFill: "#080913", text: "#fff8e8", dotStroke: "#080913" };
}

function readableLayerLine(layerColor, backgroundColor) {
  const layer = parseHexColor(layerColor);
  const background = parseHexColor(backgroundColor);
  if (!layer || !background) return layerColor || "#fff8e8";
  const layerLum = rgbLuminance(layer);
  const backgroundLum = rgbLuminance(background);
  if (Math.abs(layerLum - backgroundLum) >= 0.32) return layerColor;
  return toHex(mixRgb(layer, backgroundLum > 0.72 ? { r: 8, g: 9, b: 19 } : { r: 255, g: 248, b: 232 }, 0.48));
}

function colorLuminance(color) {
  const rgb = parseHexColor(color);
  return rgb ? rgbLuminance(rgb) : 0;
}

function parseHexColor(color) {
  const hex = color?.match(/^#([0-9a-f]{6})$/i)?.[1];
  if (!hex) return null;
  return {
    r: parseInt(hex.slice(0, 2), 16),
    g: parseInt(hex.slice(2, 4), 16),
    b: parseInt(hex.slice(4, 6), 16)
  };
}

function rgbLuminance({ r, g, b }) {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function mixRgb(a, b, amount) {
  return {
    r: Math.round(a.r + (b.r - a.r) * amount),
    g: Math.round(a.g + (b.g - a.g) * amount),
    b: Math.round(a.b + (b.b - a.b) * amount)
  };
}

function toHex({ r, g, b }) {
  return `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function markerGeometry(marker, total, quiet, unit) {
  const anchorUnitX = marker.x + quiet + 0.5;
  const anchorUnitY = marker.y + quiet + 0.5;
  const labelUnits = Math.max(4, marker.label.length * 0.78 + 1.2);
  const labelUnitX = clamp(anchorUnitX + 1.1, 0.8, total - labelUnits);
  const labelUnitY = clamp(anchorUnitY - 1.05, 1.4, total - 1.2);
  return {
    anchorX: anchorUnitX * unit,
    anchorY: anchorUnitY * unit,
    labelX: labelUnitX * unit,
    labelY: labelUnitY * unit
  };
}

function canvasPoint(event) {
  const rect = els.qrCanvas.getBoundingClientRect();
  const scaleX = els.qrCanvas.width / rect.width;
  const scaleY = els.qrCanvas.height / rect.height;
  return {
    x: (event.clientX - rect.left) * scaleX,
    y: (event.clientY - rect.top) * scaleY
  };
}

function pointToCell(point) {
  if (!hasProject()) return null;
  const dim = state.project.matrix.length;
  const quiet = state.project.quietZone;
  const total = dim + quiet * 2;
  const rect = transformedRect();
  const cell = rect.side / total;
  const x = Math.floor((point.x - rect.x) / cell) - quiet;
  const y = Math.floor((point.y - rect.y) / cell) - quiet;
  if (x < 0 || y < 0 || x >= dim || y >= dim) return null;
  return { x, y };
}

function pushUndo() {
  if (!hasProject()) return;
  state.undoStack.push({
    baseLayer: cloneLayer(state.project.baseLayer),
    baseColor: state.project.baseColor,
    baseVisible: isBaseVisible(),
    colorLayers: cloneColorLayers(state.project.colorLayers),
    layerTargets: { ...state.project.layerTargets },
    sourceInverted: Boolean(state.project.sourceInverted),
    backgroundColor: state.project.backgroundColor,
    visibleLayers: cloneVisibleLayers(state.project.visibleLayers),
    markers: cloneMarkers(state.project.markers),
    markersVisible: markersVisible()
  });
  if (state.undoStack.length > 60) state.undoStack.shift();
  updateUi();
}

function paintAt(point) {
  const cell = pointToCell(point);
  if (!cell || !hasProject()) return false;
  ensureProjectLayers(state.project);
  if (!cellMatchesLayerTarget(cell, state.activeColor)) return false;
  const target = layerTarget(state.activeColor);
  const layer = state.project.colorLayers[state.activeColor];
  if (!layer) return false;

  if (state.activeTool === "erase") {
    if (!layer?.[cell.y]?.[cell.x]) return false;
    layer[cell.y][cell.x] = false;
    state.project.savedAt = new Date().toISOString();
    state.didPaint = true;
    drawQr();
    return true;
  }

  if (layer[cell.y][cell.x]) return false;
  state.project.visibleLayers[state.activeColor] = normalizeVisibility(state.project.visibleLayers[state.activeColor]) | target;
  layer[cell.y][cell.x] = true;
  state.project.savedAt = new Date().toISOString();
  state.didPaint = true;
  drawQr();
  return true;
}

function cellMatchesLayerTarget(cell, color) {
  const wantsBlack = layerTarget(color) === TARGET_INVERTED;
  return cellIsVisuallyBlack(cell) === wantsBlack;
}

function cellIsVisuallyBlack(cell) {
  const matrixBit = Boolean(state.project.matrix[cell.y]?.[cell.x]);
  return state.project.sourceInverted ? !matrixBit : matrixBit;
}

function cellVisualTarget(cell) {
  return cellIsVisuallyBlack(cell) ? TARGET_INVERTED : TARGET_ORIGINAL;
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function currentPointerPoints() {
  return [...state.pointers.values()];
}

function cancelPendingPaint() {
  state.pendingPaint = null;
}

function cancelPendingMarker() {
  state.pendingMarker = null;
}

function beginPaintStroke(startPoint, currentPoint = startPoint) {
  state.painting = true;
  state.didPaint = false;
  pushUndo();
  paintAt(startPoint);
  if (currentPoint !== startPoint) paintAt(currentPoint);
}

function commitPendingTap() {
  if (!state.pendingPaint) return;
  const point = state.pendingPaint.point;
  cancelPendingPaint();
  beginPaintStroke(point);
}

function commitPendingMarker() {
  if (!state.pendingMarker) return;
  const point = state.pendingMarker.point;
  cancelPendingMarker();
  const cell = pointToCell(point);
  if (!cell) return;

  const existing = markerAtCell(cell);
  const label = window.prompt(existing ? "Edit marker label" : "Add marker label", existing?.label || "");
  if (label == null) return;

  const trimmed = label.trim().slice(0, 48);
  if (!trimmed && !existing) return;

  pushUndo();
  if (!trimmed) {
    state.project.markers = state.project.markers.filter((marker) => marker.id !== existing.id);
    setStatus("Marker removed.");
  } else if (existing) {
    existing.label = trimmed;
    setStatus("Marker updated.");
  } else {
    state.project.markers.push({
      id: generateUlid(),
      x: cell.x,
      y: cell.y,
      label: trimmed,
      color: state.activeColor,
      target: layerTarget(state.activeColor)
    });
    state.project.visibleLayers[state.activeColor] = normalizeVisibility(state.project.visibleLayers[state.activeColor]) | layerTarget(state.activeColor);
    setStatus("Marker added.");
  }
  state.project.savedAt = new Date().toISOString();
  invalidateSharePayload();
  drawQr();
  updateUi();
}

function markerAtCell(cell) {
  const target = layerTarget(state.activeColor);
  return state.project.markers.find((marker) => marker.x === cell.x && marker.y === cell.y && marker.color === state.activeColor && marker.target === target);
}

function handlePointerDown(event) {
  if (!hasProject()) return;
  event.preventDefault();
  els.qrCanvas.setPointerCapture(event.pointerId);
  const point = canvasPoint(event);
  state.pointers.set(event.pointerId, point);

  if (state.pointers.size === 1) {
    if (state.panMode) {
      state.panning = true;
      state.panStart = { point, view: { ...state.view } };
      return;
    }
    if (state.markerMode) {
      state.pendingMarker = { pointerId: event.pointerId, point };
      return;
    }
    state.pendingPaint = { pointerId: event.pointerId, point };
  } else if (state.pointers.size === 2) {
    cancelPendingPaint();
    cancelPendingMarker();
    state.painting = false;
    state.panning = false;
    const [a, b] = currentPointerPoints();
    state.gesture = {
      distance: distance(a, b),
      center: midpoint(a, b),
      view: { ...state.view }
    };
  }
}

function handlePointerMove(event) {
  if (!state.pointers.has(event.pointerId)) return;
  event.preventDefault();
  const point = canvasPoint(event);
  state.pointers.set(event.pointerId, point);

  if (state.pointers.size === 2 && state.gesture) {
    const [a, b] = currentPointerPoints();
    const nextCenter = midpoint(a, b);
    const nextDistance = Math.max(1, distance(a, b));
    const scale = clamp(state.gesture.view.scale * (nextDistance / state.gesture.distance), 1, 8);
    const ratio = scale / state.gesture.view.scale;
    applyView(
      scale,
      nextCenter.x - (state.gesture.center.x - state.gesture.view.x) * ratio,
      nextCenter.y - (state.gesture.center.y - state.gesture.view.y) * ratio
    );
    drawQr();
    updateUi();
    return;
  }

  if (state.panning && state.panStart) {
    applyView(
      state.panStart.view.scale,
      state.panStart.view.x + (point.x - state.panStart.point.x),
      state.panStart.view.y + (point.y - state.panStart.point.y)
    );
    drawQr();
    return;
  }

  if (state.pendingPaint?.pointerId === event.pointerId) {
    if (distance(state.pendingPaint.point, point) >= paintDragThreshold) {
      const startPoint = state.pendingPaint.point;
      cancelPendingPaint();
      beginPaintStroke(startPoint, point);
    }
    return;
  }

  if (state.pendingMarker?.pointerId === event.pointerId) {
    if (distance(state.pendingMarker.point, point) >= paintDragThreshold) {
      cancelPendingMarker();
    }
    return;
  }

  if (state.painting) paintAt(point);
}

function finishPointer(event) {
  event.preventDefault();
  if (event.type === "pointercancel") {
    cancelPendingPaint();
    cancelPendingMarker();
  } else if (state.pendingPaint?.pointerId === event.pointerId && state.pointers.size === 1) {
    commitPendingTap();
  } else if (state.pendingPaint?.pointerId === event.pointerId) {
    cancelPendingPaint();
  } else if (state.pendingMarker?.pointerId === event.pointerId && state.pointers.size === 1) {
    commitPendingMarker();
  } else if (state.pendingMarker?.pointerId === event.pointerId) {
    cancelPendingMarker();
  }
  state.pointers.delete(event.pointerId);
  const painted = state.painting && state.didPaint;
  if (state.painting && !state.didPaint) state.undoStack.pop();
  state.painting = false;
  state.panning = false;
  state.panStart = null;
  state.gesture = null;
  if (painted) invalidateSharePayload();
  updateUi();
}

async function uploadImage(file) {
  if (!file) return;
  try {
    await setLoading(isHeicFile(file) ? "Converting HEIC..." : "Loading image...");
    const bitmap = await bitmapFromFile(file);
    const maxSide = 2200;
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    els.sourceCanvas.width = Math.round(bitmap.width * scale);
    els.sourceCanvas.height = Math.round(bitmap.height * scale);
    sourceCtx.drawImage(bitmap, 0, 0, els.sourceCanvas.width, els.sourceCanvas.height);
    await extractFromCanvas(file.name || "upload");
  } catch (error) {
    setStatus(error.message || "Upload failed.");
  } finally {
    await setLoading("");
    els.imageInput.value = "";
  }
}

async function extractFromCanvas(sourceName) {
  await setLoading("Reading QR modules...");
  const imageData = sourceCtx.getImageData(0, 0, els.sourceCanvas.width, els.sourceCanvas.height);
  const sourceThumbnail = state.embedSourceThumbnail ? createSourceThumbnail() : null;
  const code = findQrCode(imageData);
  if (!code) throw new Error("No QR code found.");
  await setLoading("Finding pixel grid...");
  const extraction = extractQrMatrix(imageData, code.location, { version: code.version });
  const project = projectFromExtraction(extraction, {
    sourceName,
    decodedText: code.data || "",
    sourceThumbnail,
    paletteVersion: 2,
    inkColor: baseInk,
    paperColor: basePaper,
    paletteColors: paletteColors()
  });
  setProject(project, "QR imported.");
}

function createSourceThumbnail(maxSide = 420) {
  const width = els.sourceCanvas.width;
  const height = els.sourceCanvas.height;
  if (!width || !height) return null;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d", { alpha: false });
  context.drawImage(els.sourceCanvas, 0, 0, canvas.width, canvas.height);
  return {
    kind: "source-thumbnail",
    mimeType: "image/jpeg",
    width: canvas.width,
    height: canvas.height,
    dataUrl: canvas.toDataURL("image/jpeg", 0.82),
    capturedAt: new Date().toISOString()
  };
}

async function bitmapFromFile(file) {
  if (!isHeicFile(file)) return decodeBitmap(file);

  try {
    return await decodeBitmap(file);
  } catch {
    // Some browsers can decode HEIC natively, most Chromium builds cannot.
  }

  try {
    return await convertHeicWithHeicTo(file);
  } catch {
    // Fall back to the smaller decoder for older HEIC variants.
  }

  try {
    return await decodeBitmap(await convertHeicWithHeic2Any(file));
  } catch (error) {
    throw new Error(`This HEIC variant is not supported by the browser decoders. Try exporting it as PNG or JPEG first. ${error?.message || ""}`.trim());
  }
}

async function decodeBitmap(imageBlob) {
  if ("createImageBitmap" in window) return createImageBitmap(imageBlob);

  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(imageBlob);
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not decode image."));
    };
    image.src = url;
  });
}

async function convertHeicWithHeicTo(file) {
  const heicModule = await import("heic-to");
  const heicTo = heicModule.heicTo || heicModule.default?.heicTo || heicModule.default;
  const converted = await heicTo({ blob: file, type: "image/png", quality: 0.96 });
  return decodeBitmap(converted);
}

async function convertHeicWithHeic2Any(file) {
  const { default: heic2any } = await import("heic2any");
  const converted = await heic2any({ blob: file, toType: "image/png", quality: 0.96 });
  return Array.isArray(converted) ? converted[0] : converted;
}

function isHeicFile(file) {
  return /hei[cf]$/i.test(file.name || "") || /hei[cf]/i.test(file.type || "");
}

async function openProject(file) {
  if (!file) return;
  try {
    const project = deserializeProject(JSON.parse(await file.text()));
    validateProject(project);
    setProject(project, "Project opened.");
  } catch (error) {
    setStatus(error.message || "Could not open project.");
  } finally {
    els.projectInput.value = "";
  }
}

function validateProject(project) {
  const dim = project?.matrix?.length;
  if (project?.version !== 6 || !isUlid(project.id) || typeof project.name !== "string" || !dim) {
    throw new Error("Project file is not valid.");
  }
  for (let y = 0; y < dim; y += 1) {
    if (!Array.isArray(project.matrix[y]) || project.matrix[y].length !== dim) {
      throw new Error("Project matrix is not valid.");
    }
  }
  if (!project.quietZone || !project.backgroundColor || !project.baseLayer || !project.baseColor || !project.colorLayers || !project.layerTargets || !project.visibleLayers || !("sourceThumbnail" in project) || !Array.isArray(project.markers) || typeof project.markersVisible !== "boolean") {
    throw new Error("Project file is not current.");
  }
  project.sourceInverted = Boolean(project.sourceInverted);
  ensureProjectLayers(project);
}

function resetColors() {
  if (!hasProject()) return;
  pushUndo();
  state.project.backgroundColor = defaultBackgroundColor(state.project);
  state.project.baseLayer = normalizeLayer(state.project.matrix, state.project.matrix.length);
  state.project.baseColor = defaultBaseColor(state.project);
  state.project.baseVisible = true;
  state.project.colorLayers = defaultColorLayers(state.project);
  state.project.layerTargets = defaultLayerTargets();
  state.project.markers = [];
  state.project.markersVisible = true;
  state.layerTargets = { ...state.project.layerTargets };
  state.project.visibleLayers = defaultVisibleLayers();
  state.project.savedAt = new Date().toISOString();
  invalidateSharePayload();
  drawQr();
  updateUi();
}

function fitView() {
  if (!hasProject()) return;
  resetView();
  drawQr();
  updateUi();
}

function togglePanMode() {
  if (!hasProject()) return;
  cancelPendingPaint();
  cancelPendingMarker();
  state.panMode = !state.panMode;
  state.markerMode = false;
  state.painting = false;
  state.panning = false;
  state.panStart = null;
  updateUi();
  setStatus(state.panMode ? "Move canvas." : "Paint mode.");
}

function toggleMarkerMode() {
  if (!hasProject()) return;
  cancelPendingPaint();
  cancelPendingMarker();
  state.markerMode = !state.markerMode;
  state.panMode = false;
  state.painting = false;
  state.panning = false;
  state.panStart = null;
  updateUi();
  setStatus(state.markerMode ? "Tap a module to label it." : "Paint mode.");
}

function toggleMarkerVisibility() {
  if (!hasProject()) return;
  state.project.markersVisible = !markersVisible();
  state.project.savedAt = new Date().toISOString();
  invalidateSharePayload();
  drawQr();
  updateUi();
  setStatus(markersVisible() ? "Markers shown." : "Markers hidden.");
}

function handleWheel(event) {
  if (!hasProject()) return;
  event.preventDefault();
  zoomAt(event.deltaY < 0 ? 1.18 : 1 / 1.18, canvasPoint(event));
}

async function connectBluesky() {
  const handle = els.bskyHandle.value.trim();
  const password = els.bskyPassword.value.trim();
  if (!handle || !password) {
    setStatus("Enter Bluesky handle and app password.");
    return;
  }
  try {
    setStatus("Connecting Bluesky...");
    state.bskySession = await loginBluesky(handle, password);
    els.bskyPassword.value = "";
    updateUi();
    setStatus(`Connected as ${state.bskySession.handle}.`);
  } catch (error) {
    setStatus(error.message || "Bluesky connect failed.");
  }
}

async function previewBlueskyPost() {
  if (!hasProject()) return;
  if (!state.bskySession) {
    openSettings();
    setStatus("Connect Bluesky in settings first.");
    return;
  }
  try {
    await setLoading("Preparing preview...");
    const payload = await prepareSharePayload(state.project);
    state.sharePayload = payload.status === "ready" ? payload : null;
    openPostPreview(payload);
    setStatus("Preview ready.");
  } catch (error) {
    setStatus(error.message || "Post preview failed.");
  } finally {
    await setLoading("");
  }
}

async function confirmBlueskyPost() {
  if (!state.postPreviewPayload || !state.bskySession) return;
  try {
    closePostPreview({ keepPayload: true });
    await setLoading("Posting to Bluesky...");
    const payload = await prepareSharePayload(state.project);
    const posted = await postQrxelToBluesky({
      session: state.bskySession,
      caption: state.postPreviewPayload.caption,
      images: payload.images,
      project: state.project
    });
    state.bskySession = posted.session;
    clearPostPreviewPayload();
    updateUi();
    setStatus("Posted to Bluesky.");
  } catch (error) {
    setStatus(error.message || "Bluesky post failed.");
  } finally {
    clearPostPreviewPayload();
    await setLoading("");
  }
}

function openPostPreview(payload) {
  clearPostPreviewPayload();
  const caption = els.bskyCaption.value.trim() || blueskyCaption();
  state.postPreviewPayload = { ...payload, caption };
  els.postPreviewText.textContent = caption;
  showPostPreviewImage("original", els.postPreviewArt, els.postPreviewArtAlt, () => originalAltText(state.project), payload.images);
  showPostPreviewImage("inverted", els.postPreviewInverted, els.postPreviewInvertedAlt, () => invertedAltText(state.project), payload.images);
  showPostPreviewImage("layers", els.postPreviewLayers, els.postPreviewLayersAlt, () => layersAltText(state.project), payload.images);
  showPostPreviewImage("source", els.postPreviewInput, els.postPreviewInputAlt, inputAltText, payload.images);
  els.postPreviewOverlay.hidden = false;
}

function showPostPreviewImage(key, img, altEl, altText, images) {
  const image = images.find((item) => item.key === key);
  const figure = img.closest("figure");
  const altRow = altEl.closest("p");
  if (!image) {
    img.removeAttribute("src");
    altEl.textContent = "";
    figure.hidden = true;
    altRow.hidden = true;
    return;
  }
  const url = URL.createObjectURL(image.blob);
  state.postPreviewUrls.push(url);
  img.src = url;
  altEl.textContent = altText();
  figure.hidden = false;
  altRow.hidden = false;
}

function closePostPreview(options = {}) {
  els.postPreviewOverlay.hidden = true;
  if (!options.keepPayload) clearPostPreviewPayload();
}

function clearPostPreviewPayload() {
  for (const url of state.postPreviewUrls) URL.revokeObjectURL(url);
  state.postPreviewUrls = [];
  state.postPreviewPayload = null;
  els.postPreviewInput.removeAttribute("src");
  els.postPreviewArt.removeAttribute("src");
  els.postPreviewInverted.removeAttribute("src");
  els.postPreviewLayers.removeAttribute("src");
}

function forgetBluesky() {
  clearBlueskySession();
  state.bskySession = null;
  els.bskyPassword.value = "";
  updateUi();
  setStatus("Bluesky forgotten.");
}

function setEmbedSourceThumbnail(enabled) {
  state.embedSourceThumbnail = enabled;
  saveEmbedSourceThumbnailSetting(enabled);
  if (!enabled) {
    if (hasProject()) state.project.sourceThumbnail = null;
    removeSavedProjectThumbnail();
    setStatus("Source thumbnails will not be embedded.");
  } else {
    setStatus("Source thumbnails enabled for new imports.");
  }
  updateUi();
}

function setProjectName(value) {
  if (!hasProject()) return;
  const nextName = String(value || "").trim().slice(0, 80);
  if (state.project.name === nextName) return;
  state.project.name = nextName;
  state.project.savedAt = new Date().toISOString();
  invalidateSharePayload();
}

function openSettings() {
  els.settingsOverlay.hidden = false;
}

function closeSettings() {
  els.settingsOverlay.hidden = true;
}

function bindEvents() {
  els.invertButton.addEventListener("click", invertPolarity);
  els.settingsButton.addEventListener("click", openSettings);
  els.closeSettingsButton.addEventListener("click", closeSettings);
  els.settingsOverlay.addEventListener("click", (event) => {
    if (event.target === els.settingsOverlay) closeSettings();
  });
  els.postPreviewOverlay.addEventListener("click", (event) => {
    if (event.target === els.postPreviewOverlay) closePostPreview();
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !els.settingsOverlay.hidden) closeSettings();
    if (event.key === "Escape" && !els.postPreviewOverlay.hidden) closePostPreview();
  });
  els.bskyLoginButton.addEventListener("click", connectBluesky);
  els.embedSourceThumbnail.addEventListener("change", () => setEmbedSourceThumbnail(els.embedSourceThumbnail.checked));
  els.projectName.addEventListener("input", () => setProjectName(els.projectName.value));
  els.bskyPostButton.addEventListener("click", previewBlueskyPost);
  els.confirmBskyPostButton.addEventListener("click", confirmBlueskyPost);
  document.querySelectorAll('[data-action="close-post-preview"]').forEach((button) => {
    button.addEventListener("click", () => closePostPreview());
  });
  els.bskyForgetButton.addEventListener("click", forgetBluesky);
  els.zoomOutButton.addEventListener("click", () => zoomAt(1 / 1.35));
  els.fitViewButton.addEventListener("click", fitView);
  els.zoomInButton.addEventListener("click", () => zoomAt(1.35));
  els.panModeButton.addEventListener("click", togglePanMode);
  els.markerModeButton.addEventListener("click", toggleMarkerMode);
  els.toggleMarkersButton.addEventListener("click", toggleMarkerVisibility);
  document.querySelector('[data-action="upload"]').addEventListener("click", () => els.imageInput.click());
  document.querySelector('[data-action="open-project"]').addEventListener("click", () => els.projectInput.click());
  els.imageInput.addEventListener("change", () => uploadImage(els.imageInput.files[0]));
  els.projectInput.addEventListener("change", () => openProject(els.projectInput.files[0]));

  els.saveButton.addEventListener("click", () => {
    if (!hasProject()) return;
    saveLastProject(state.project, { includeSourceThumbnail: state.embedSourceThumbnail });
    setStatus("Saved on this device.");
  });
  els.exportSvgButton.addEventListener("click", () => exportSvg(state.project));
  els.exportPngButton.addEventListener("click", () => exportPng(state.project));
  els.exportProjectButton.addEventListener("click", () => exportProjectJson(state.project, { includeSourceThumbnail: state.embedSourceThumbnail }));
  els.resetButton.addEventListener("click", resetColors);
  els.undoButton.addEventListener("click", () => {
    restoreUndo(state.undoStack.pop());
    drawQr();
    updateUi();
  });

  els.qrCanvas.addEventListener("pointerdown", handlePointerDown);
  els.qrCanvas.addEventListener("pointermove", handlePointerMove);
  els.qrCanvas.addEventListener("pointerup", finishPointer);
  els.qrCanvas.addEventListener("pointercancel", finishPointer);
  els.qrCanvas.addEventListener("wheel", handleWheel, { passive: false });
  window.addEventListener("resize", resizeCanvas);
}

function invertPolarity() {
  if (!hasProject()) return;
  pushUndo();
  invertProjectPolarity(state.project, { baseInk, basePaper });
  invalidateSharePayload();
  drawQr();
  updateUi();
  setStatus(state.project.sourceInverted ? "Showing light-on-dark source." : "Showing dark-on-light source.");
}

function restoreUndo(previous) {
  if (!previous || !hasProject()) return;
  state.project.sourceInverted = Boolean(previous.sourceInverted);
  state.project.backgroundColor = previous.backgroundColor;
  state.project.baseLayer = cloneLayer(previous.baseLayer);
  state.project.baseColor = previous.baseColor;
  state.project.baseVisible = previous.baseVisible !== false;
  state.project.colorLayers = cloneColorLayers(previous.colorLayers);
  state.project.layerTargets = previous.layerTargets;
  state.layerTargets = { ...state.project.layerTargets };
  state.project.visibleLayers = cloneVisibleLayers(previous.visibleLayers);
  state.project.markers = cloneMarkers(previous.markers);
  state.project.markersVisible = previous.markersVisible !== false;
  state.project.savedAt = new Date().toISOString();
  invalidateSharePayload();
}

function registerServiceWorker() {
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
  }
}

function restoreSavedProject() {
  const saved = loadLastProject();
  if (saved) {
    try {
      validateProject(saved);
      setProject(saved, "Last project restored.");
    } catch {
      updateUi();
    }
  }
}

function init() {
  renderPalette();
  els.bskyCaption.value = blueskyCaption();
  if (state.bskySession?.handle) els.bskyHandle.value = state.bskySession.handle;
  bindEvents();
  resizeCanvas();
  restoreSavedProject();
  updateUi();
  registerServiceWorker();
}

init();
