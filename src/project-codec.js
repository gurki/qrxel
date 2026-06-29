const bitmapEncoding = "base64-bits-v1";

export function serializeProject(project) {
  const dim = project.matrix.length;
  const serialized = {
    ...project,
    version: 4,
    sourceThumbnail: project.sourceThumbnail || project.originalImage || null,
    bitmapEncoding,
    dimension: dim,
    matrixBits: packLayer(project.matrix),
    colorLayerBits: Object.fromEntries(
      Object.entries(project.colorLayers || {}).map(([color, layer]) => [color, packLayer(layer)])
    )
  };
  delete serialized.matrix;
  delete serialized.baseLayer;
  delete serialized.colorLayers;
  delete serialized.originalImage;
  return serialized;
}

export function deserializeProject(project) {
  if (!project?.bitmapEncoding) return project;
  if (project.bitmapEncoding !== bitmapEncoding) {
    throw new Error("Project bitmap encoding is not supported.");
  }
  const dim = project.dimension;
  if (!Number.isInteger(dim) || dim <= 0) {
    throw new Error("Project bitmap dimension is not valid.");
  }
  const matrix = unpackLayer(project.matrixBits, dim);
  const deserialized = {
    ...project,
    version: 3,
    matrix,
    baseLayer: project.baseLayerBits ? unpackLayer(project.baseLayerBits, dim) : cloneLayer(matrix),
    colorLayers: Object.fromEntries(
      Object.entries(project.colorLayerBits || {}).map(([color, bits]) => [color, unpackLayer(bits, dim)])
    )
  };
  delete deserialized.bitmapEncoding;
  delete deserialized.dimension;
  delete deserialized.matrixBits;
  delete deserialized.baseLayerBits;
  delete deserialized.colorLayerBits;
  if (!("sourceThumbnail" in deserialized)) deserialized.sourceThumbnail = deserialized.originalImage || null;
  delete deserialized.originalImage;
  return deserialized;
}

function cloneLayer(layer) {
  return layer.map((row) => row.slice());
}

export function packLayer(layer) {
  const dim = layer.length;
  const bitCount = dim * dim;
  const bytes = new Uint8Array(Math.ceil(bitCount / 8));
  let bitIndex = 0;
  for (let y = 0; y < dim; y += 1) {
    for (let x = 0; x < dim; x += 1) {
      if (layer[y]?.[x]) bytes[Math.floor(bitIndex / 8)] |= 1 << (7 - (bitIndex % 8));
      bitIndex += 1;
    }
  }
  return bytesToBase64(bytes);
}

export function unpackLayer(bits, dim) {
  const bytes = base64ToBytes(bits || "");
  const layer = [];
  let bitIndex = 0;
  for (let y = 0; y < dim; y += 1) {
    const row = [];
    for (let x = 0; x < dim; x += 1) {
      row.push(Boolean(bytes[Math.floor(bitIndex / 8)] & (1 << (7 - (bitIndex % 8)))));
      bitIndex += 1;
    }
    layer.push(row);
  }
  return layer;
}

function bytesToBase64(bytes) {
  if (typeof btoa === "function") {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }
  return Buffer.from(bytes).toString("base64");
}

function base64ToBytes(value) {
  if (typeof atob === "function") {
    const binary = atob(value);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  }
  return Uint8Array.from(Buffer.from(value, "base64"));
}
