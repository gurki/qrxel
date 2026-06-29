import { TARGET_INVERTED, TARGET_ORIGINAL, visibilityAllows } from "../layer-state.js";
import { serializeProject } from "../project-codec.js";

const previewBackground = "#080913";
const socialPngSize = 1200;
const socialPngMaxBytes = 2 * 1024 * 1024;

export function exportProjectJson(project, options = {}) {
  if (!project) return;
  const exportedAt = new Date();
  downloadBlob(
    new Blob([JSON.stringify(serializeProject({ ...project, savedAt: exportedAt.toISOString() }, options), null, 2)], { type: "application/json" }),
    projectFilename(project, "json", exportedAt)
  );
}

export function exportSvg(project) {
  if (!project) return;
  const dim = project.matrix.length;
  const quiet = project.quietZone;
  const total = dim + quiet * 2;
  const backgroundColor = exportBackgroundColor(project);
  const rects = [
    ...baseRects(project, quiet, backgroundColor),
    ...layerRects(project, quiet, backgroundColor)
  ];

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${total * 16}" height="${total * 16}" shape-rendering="crispEdges">`,
    `<rect width="100%" height="100%" fill="${backgroundColor}"/>`,
    ...rects,
    markerSvg(project, quiet),
    "</svg>"
  ].join("");

  downloadBlob(new Blob([svg], { type: "image/svg+xml" }), projectFilename(project, "svg"));
}

export async function exportPng(project) {
  if (!project) return;
  const exportedAt = new Date();
  const blob = await makeCurrentPngBlob(project);
  downloadBlob(blob, projectFilename(project, "png", exportedAt));
}

export async function makeCurrentPngBlob(project) {
  return canvasToBlob(makeProjectCanvas(project, currentPngExportSize(project).width), "image/png");
}

export function currentPngExportSize(project) {
  const total = project.matrix.length + project.quietZone * 2;
  const scale = Math.max(8, Math.floor(2600 / total));
  const size = total * scale;
  return { width: size, height: size, scale };
}

export async function makeSocialPngBlob(project, variant = "original") {
  const canvas = makeProjectCanvas(socialProjectVariant(project, variant), socialPngSize);
  let blob = await canvasToBlob(canvas, "image/png");
  if (blob.size > socialPngMaxBytes) {
    const smallerCanvas = makeProjectCanvas(socialProjectVariant(project, variant), 960);
    blob = await canvasToBlob(smallerCanvas, "image/png");
  }
  return blob;
}

export async function makeInputPngBlob(project) {
  return canvasToBlob(makeProjectCanvas(inputOnlyProject(project), socialPngSize), "image/png");
}

export async function prepareSharePayload(project, exportedAt = new Date()) {
  if (!project) return { status: "missing-project" };
  const inputBlob = await makeInputPngBlob(project);
  const imageSpecs = [];
  for (const key of ["original", "inverted", "layers"]) {
    if (socialVariantHasContent(project, key)) {
      imageSpecs.push({ key, blob: await makeSocialPngBlob(project, key) });
    }
  }
  imageSpecs.push({ key: "source", blob: inputBlob });
  const images = imageSpecs.map(({ key, blob }) => socialImage(key, blob, project, exportedAt));
  return {
    status: "ready",
    blob: images[0]?.blob || inputBlob,
    inputBlob,
    originalBlob: images.find((image) => image.key === "original")?.blob || null,
    invertedBlob: images.find((image) => image.key === "inverted")?.blob || null,
    layersBlob: images.find((image) => image.key === "layers")?.blob || null,
    images,
    files: images.map((image) => image.file),
    text: shareCaption(project),
    altText: shareAltText(project)
  };
}

export async function shareQrxel(project, preparedPayload = null) {
  if (!project) return { status: "missing-project" };
  const payload = preparedPayload || await prepareSharePayload(project);
  if (payload.status !== "ready") return payload;
  const { images, text } = payload;
  const preferredFiles = images.map((image) => image.file);
  const preferredShare = { title: "qrxel", text, files: preferredFiles };

  if (navigator.canShare?.(preferredShare)) {
    try {
      await navigator.share(preferredShare);
      return { status: "shared", images };
    } catch (error) {
      if (error?.name === "AbortError") return { status: "cancelled", images };
    }
  }

  const singleShare = { title: "qrxel", text, files: [images[0].file] };
  if (navigator.canShare?.(singleShare)) {
    try {
      await navigator.share(singleShare);
      return { status: "shared", images };
    } catch (error) {
      if (error?.name === "AbortError") return { status: "cancelled", images };
    }
  }

  for (const image of images) downloadBlob(image.blob, image.file.name);
  await copyText(text);
  return { status: "fallback", images };
}

export function shareCaption() {
  return "I made a #qrxel";
}

export function shareAltText() {
  return "A colorful pixel-art QR code artwork made with qrxel.";
}

export function socialExportSize() {
  return { width: socialPngSize, height: socialPngSize };
}

export function makeSvgString(project) {
  const dim = project.matrix.length;
  const quiet = project.quietZone;
  const total = dim + quiet * 2;
  const backgroundColor = exportBackgroundColor(project);
  const rects = [
    ...baseRects(project, quiet, backgroundColor),
    ...layerRects(project, quiet, backgroundColor)
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="${backgroundColor}"/>${rects.join("")}${markerSvg(project, quiet)}</svg>`;
}

function shouldDraw(project, color, backgroundColor) {
  return Boolean(color && color.toLowerCase() !== backgroundColor.toLowerCase());
}

function makeProjectCanvas(project, size) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { alpha: false });
  ctx.imageSmoothingEnabled = false;
  drawProjectToContext(ctx, project, size);
  return canvas;
}

function inputOnlyProject(project) {
  return {
    ...project,
    baseVisible: true,
    colorLayers: {},
    visibleLayers: {},
    markers: [],
    markersVisible: false
  };
}

export function socialProjectVariant(project, variant) {
  if (variant === "source") return inputOnlyProject(project);
  if (variant === "layers") {
    return {
      ...project,
      baseVisible: false,
      visibleLayers: visibleLayersFor(project, {
        original: (color) => layerVisible(project, color, TARGET_ORIGINAL),
        inverted: (color) => layerVisible(project, color, TARGET_INVERTED)
      })
    };
  }
  const markerTarget = variant === "inverted" ? TARGET_INVERTED : TARGET_ORIGINAL;
  const sourceInverted = variant === "inverted" ? !project.sourceInverted : project.sourceInverted;
  return {
    ...project,
    baseVisible: true,
    sourceInverted,
    backgroundColor: variant === "inverted" ? project.baseColor : project.backgroundColor,
    baseColor: variant === "inverted" ? project.backgroundColor : project.baseColor,
    markers: (project.markers || [])
      .filter((marker) => (marker.target || TARGET_ORIGINAL) === markerTarget)
      .map((marker) => ({ ...marker, target: TARGET_ORIGINAL })),
    visibleLayers: visibleLayersFor(project, {
      original: (color) => layerVisible(project, color, markerTarget),
      inverted: () => false
    })
  };
}

export function socialVariantHasContent(project, variant) {
  if (variant === "source") return true;
  const variantProject = socialProjectVariant(project, variant);
  return hasVisiblePaint(variantProject) || projectMarkers(variantProject).length > 0;
}

function visibleLayersFor(project, value) {
  return Object.fromEntries(
    Object.keys(project.colorLayers || {}).map((color) => {
      const original = typeof value.original === "function" ? value.original(color) : value.original;
      const inverted = typeof value.inverted === "function" ? value.inverted(color) : value.inverted;
      return [color, (original ? TARGET_ORIGINAL : 0) | (inverted ? TARGET_INVERTED : 0)];
    })
  );
}

function socialImage(key, blob, project, exportedAt) {
  return {
    key,
    blob,
    file: new File([blob], projectVariantFilename(project, key, "png", exportedAt), { type: "image/png" })
  };
}

function drawProjectToContext(ctx, project, size) {
  const dim = project.matrix.length;
  const quiet = project.quietZone;
  const total = dim + quiet * 2;
  const scale = size / total;
  const backgroundColor = exportBackgroundColor(project);

  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = backgroundColor;
  ctx.fillRect(0, 0, size, size);
  if (project.baseVisible !== false) {
    drawLayer(ctx, projectBaseColor(project), projectBaseLayer(project), project, backgroundColor, quiet, scale);
  }
  for (const [color, layer] of projectLayerEntries(project)) {
    if (!shouldDraw(project, color, backgroundColor)) continue;
    drawLayer(ctx, color, layer, project, backgroundColor, quiet, scale);
  }
  drawMarkersToContext(ctx, project, quiet, scale);
}

function canvasToBlob(canvas, type) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not create image blob."));
    }, type);
  });
}

async function copyText(text) {
  try {
    await navigator.clipboard?.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function exportBackgroundColor(project) {
  return project.baseVisible === false ? previewBackground : project.backgroundColor;
}

function layerRects(project, quiet, backgroundColor) {
  const dim = project.matrix.length;
  const rects = [];
  for (const [color, layer] of projectLayerEntries(project)) {
    if (!shouldDraw(project, color, backgroundColor)) continue;
    for (let y = 0; y < dim; y += 1) {
      for (let x = 0; x < dim; x += 1) {
        if (layer[y]?.[x] && layerVisible(project, color, cellVisualTarget(project, x, y))) {
          rects.push(`<rect x="${x + quiet}" y="${y + quiet}" width="1" height="1" fill="${color}"/>`);
        }
      }
    }
  }
  return rects;
}

function hasVisiblePaint(project) {
  const backgroundColor = exportBackgroundColor(project);
  const dim = project.matrix.length;
  for (const [color, layer] of projectLayerEntries(project)) {
    if (!shouldDraw(project, color, backgroundColor)) continue;
    for (let y = 0; y < dim; y += 1) {
      for (let x = 0; x < dim; x += 1) {
        if (layer[y]?.[x] && layerVisible(project, color, cellVisualTarget(project, x, y))) {
          return true;
        }
      }
    }
  }
  return false;
}

function baseRects(project, quiet, backgroundColor) {
  if (project.baseVisible === false) return [];
  const color = projectBaseColor(project);
  if (!color || color.toLowerCase() === backgroundColor.toLowerCase()) return [];
  const dim = project.matrix.length;
  const layer = projectBaseLayer(project);
  const rects = [];
  for (let y = 0; y < dim; y += 1) {
    for (let x = 0; x < dim; x += 1) {
      if (layer[y]?.[x]) {
        rects.push(`<rect x="${x + quiet}" y="${y + quiet}" width="1" height="1" fill="${color}"/>`);
      }
    }
  }
  return rects;
}

function drawLayer(ctx, color, layer, project, backgroundColor, quiet, scale) {
  if (!color || !layer || color.toLowerCase() === backgroundColor.toLowerCase()) return;
  const dim = project.matrix.length;
  ctx.fillStyle = color;
  for (let y = 0; y < dim; y += 1) {
    for (let x = 0; x < dim; x += 1) {
      if (layer[y]?.[x] && layerVisible(project, color, cellVisualTarget(project, x, y))) {
        ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
      }
    }
  }
}

function drawMarkersToContext(ctx, project, quiet, scale) {
  const markers = projectMarkers(project);
  if (!markers.length) return;
  const total = project.matrix.length + quiet * 2;
  const fontSize = 1.7 * scale;
  const backgroundColor = exportBackgroundColor(project);
  ctx.save();
  ctx.font = `900 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  ctx.textBaseline = "middle";
  ctx.lineJoin = "miter";
  ctx.lineCap = "square";

  for (const marker of markers) {
    const theme = markerTheme(backgroundColor, marker.color);
    const geometry = markerGeometry(marker, total, quiet, scale);
    const metrics = ctx.measureText(marker.label);
    const paddingX = 0.45 * scale;
    const paddingY = 0.32 * scale;
    const boxX = geometry.labelX - paddingX;
    const boxY = geometry.labelY - fontSize * 0.5 - paddingY;
    const boxW = metrics.width + paddingX * 2;
    const boxH = fontSize + paddingY * 2;

    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 0.16 * scale;
    ctx.beginPath();
    ctx.moveTo(geometry.anchorX, geometry.anchorY);
    ctx.lineTo(boxX, geometry.labelY);
    ctx.stroke();

    ctx.fillStyle = theme.boxFill;
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeRect(boxX, boxY, boxW, boxH);
    ctx.fillStyle = theme.text;
    ctx.fillText(marker.label, geometry.labelX, geometry.labelY);

    const dot = 0.34 * scale;
    ctx.fillStyle = marker.color;
    ctx.fillRect(geometry.anchorX - dot / 2, geometry.anchorY - dot / 2, dot, dot);
    ctx.strokeStyle = theme.dotStroke;
    ctx.lineWidth = 0.08 * scale;
    ctx.strokeRect(geometry.anchorX - dot / 2, geometry.anchorY - dot / 2, dot, dot);
  }
  ctx.restore();
}

function markerSvg(project, quiet) {
  const markers = projectMarkers(project);
  if (!markers.length) return "";
  const total = project.matrix.length + quiet * 2;
  const backgroundColor = exportBackgroundColor(project);
  const items = markers.map((marker) => {
    const theme = markerTheme(backgroundColor, marker.color);
    const geometry = markerGeometry(marker, total, quiet, 1);
    const label = escapeXml(marker.label);
    const boxW = marker.label.length * 1.08 + 0.9;
    const boxH = 2.2;
    const boxX = geometry.labelX - 0.45;
    const boxY = geometry.labelY - 1.25;
    const dot = 0.34;
    return [
      `<line x1="${fmt(geometry.anchorX)}" y1="${fmt(geometry.anchorY)}" x2="${fmt(boxX)}" y2="${fmt(geometry.labelY)}" stroke="${theme.line}" stroke-width="0.16"/>`,
      `<rect x="${fmt(boxX)}" y="${fmt(boxY)}" width="${fmt(boxW)}" height="${fmt(boxH)}" fill="${theme.boxFill}" stroke="${theme.line}" stroke-width="0.16"/>`,
      `<text x="${fmt(geometry.labelX)}" y="${fmt(geometry.labelY)}" fill="${theme.text}" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="1.7" font-weight="900" dominant-baseline="middle">${label}</text>`,
      `<rect x="${fmt(geometry.anchorX - dot / 2)}" y="${fmt(geometry.anchorY - dot / 2)}" width="${fmt(dot)}" height="${fmt(dot)}" fill="${marker.color}" stroke="${theme.dotStroke}" stroke-width="0.08"/>`
    ].join("");
  }).join("");
  return `<g class="qrxel-markers">${items}</g>`;
}

function markerGeometry(marker, total, quiet, scale) {
  const anchorUnitX = marker.x + quiet + 0.5;
  const anchorUnitY = marker.y + quiet + 0.5;
  const labelUnits = Math.max(4, marker.label.length * 0.78 + 1.2);
  const labelUnitX = clamp(anchorUnitX + 1.1, 0.8, total - labelUnits);
  const labelUnitY = clamp(anchorUnitY - 1.05, 1.4, total - 1.2);
  return {
    anchorX: anchorUnitX * scale,
    anchorY: anchorUnitY * scale,
    labelX: labelUnitX * scale,
    labelY: labelUnitY * scale
  };
}

function projectMarkers(project) {
  if (project.markersVisible === false) return [];
  const dim = project.matrix.length;
  return (project.markers || []).filter((marker) => (
    marker?.label &&
    marker?.color &&
    layerVisible(project, marker.color, marker.target || TARGET_ORIGINAL) &&
    Number.isFinite(marker.x) &&
    Number.isFinite(marker.y) &&
    marker.x >= 0 &&
    marker.y >= 0 &&
    marker.x < dim &&
    marker.y < dim
  ));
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

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function fmt(value) {
  return Number(value.toFixed(3)).toString();
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function projectBaseLayer(project) {
  return project.baseLayer;
}

function projectBaseColor(project) {
  return project.baseColor;
}

function projectLayerEntries(project) {
  return Object.entries(project.colorLayers || {});
}

function layerVisible(project, color, target) {
  const value = project.visibleLayers?.[color];
  return visibilityAllows(value, target);
}

function cellVisualTarget(project, x, y) {
  const matrixBit = Boolean(project.matrix?.[y]?.[x]);
  const visuallyBlack = project.sourceInverted ? !matrixBit : matrixBit;
  return visuallyBlack ? TARGET_INVERTED : TARGET_ORIGINAL;
}

export function projectFilename(project, extension, exportedAt = new Date()) {
  const label = readableProjectLabel(project);
  return `qrxel-${timestampSlug(exportedAt)}-${label}.${extension}`;
}

function projectVariantFilename(project, variant, extension, exportedAt = new Date()) {
  const label = readableProjectLabel(project);
  return `qrxel-${timestampSlug(exportedAt)}-${label}-${variant}.${extension}`;
}

function readableProjectLabel(project) {
  if (project.name?.trim()) return slugify(project.name.trim());
  const decodedLabel = labelFromDecodedText(project.decodedText);
  return slugify(decodedLabel || stripFileExtension(project.sourceName || "") || "qr");
}

function labelFromDecodedText(decodedText) {
  const value = decodedText?.trim();
  if (!value) return "";
  try {
    const url = new URL(value);
    const path = url.pathname.replace(/\/+$/g, "");
    return `${url.hostname}${path}`;
  } catch {
    return value;
  }
}

function timestampSlug(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "z").replace("T", "-");
}

function slugify(value) {
  const base = value
    .replace(/[^a-z0-9_-]+/gi, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase()
    .slice(0, 72)
    .replace(/-$/g, "");
  return base || "qr";
}

function stripFileExtension(value) {
  return value.replace(/\.[^.]+$/, "");
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
