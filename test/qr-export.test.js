import test from "node:test";
import assert from "node:assert/strict";
import jsQR from "jsqr";
import QRCode from "qrcode";
import { currentPngExportSize, makeSvgString, prepareSharePayload, projectFilename, shareAltText, shareCaption, socialExportSize, socialProjectVariant, socialVariantHasContent } from "../src/qr/exporters.js";
import { extractQrMatrix, projectFromExtraction, scoreQrMatrix } from "../src/qr/extract.js";
import { findQrCode } from "../src/qr/scan.js";
import { invertProjectPolarity } from "../src/project.js";
import { artworkAltText, inputAltText, invertedAltText, layersAltText, originalAltText, postQrxelToBluesky, tagFacets } from "../src/bluesky.js";
import { deserializeProject, packLayer, serializeProject, unpackLayer } from "../src/project-codec.js";
import { loadEmbedSourceThumbnailSetting, removeSavedProjectThumbnail, saveEmbedSourceThumbnailSetting, saveLastProject } from "../src/storage.js";
import { TARGET_INVERTED, TARGET_ORIGINAL } from "../src/layer-state.js";
import { isUlid } from "../src/ulid.js";

function matrixFromSymbol(symbol) {
  const dim = symbol.modules.size;
  const matrix = [];
  for (let y = 0; y < dim; y += 1) {
    const row = [];
    for (let x = 0; x < dim; x += 1) row.push(Boolean(symbol.modules.get(x, y)));
    matrix.push(row);
  }
  return matrix;
}

function jsonResponse(data, init = {}) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init
  });
}

function rgbaFromMatrix(matrix, scale = 12, quiet = 4, inverted = false) {
  const dim = matrix.length;
  const size = (dim + quiet * 2) * scale;
  const data = new Uint8ClampedArray(size * size * 4);
  data.fill(inverted ? 0 : 255);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;

  for (let y = 0; y < dim; y += 1) {
    for (let x = 0; x < dim; x += 1) {
      if (!matrix[y][x] && !inverted) continue;
      if (matrix[y][x] && inverted) {
        for (let py = 0; py < scale; py += 1) {
          for (let px = 0; px < scale; px += 1) {
            const ix = ((y + quiet) * scale + py) * size + ((x + quiet) * scale + px);
            data[ix * 4] = 255;
            data[ix * 4 + 1] = 255;
            data[ix * 4 + 2] = 255;
            data[ix * 4 + 3] = 255;
          }
        }
        continue;
      }
      for (let py = 0; py < scale; py += 1) {
        for (let px = 0; px < scale; px += 1) {
          const ix = ((y + quiet) * scale + py) * size + ((x + quiet) * scale + px);
          data[ix * 4] = 0;
          data[ix * 4 + 1] = 0;
          data[ix * 4 + 2] = 0;
          data[ix * 4 + 3] = 255;
        }
      }
    }
  }

  return { data, width: size, height: size };
}

function photoLikeImageWithQr(matrix) {
  const width = 2200;
  const height = 1650;
  const data = new Uint8ClampedArray(width * height * 4);
  const bg = [16, 58, 105, 255];
  for (let i = 0; i < data.length; i += 4) {
    data[i] = bg[0];
    data[i + 1] = bg[1];
    data[i + 2] = bg[2];
    data[i + 3] = bg[3];
  }

  const scale = 22;
  const quiet = 4;
  const startX = 720;
  const startY = 360;
  const total = matrix.length + quiet * 2;
  for (let y = 0; y < total; y += 1) {
    for (let x = 0; x < total; x += 1) {
      const moduleX = x - quiet;
      const moduleY = y - quiet;
      const isDark = moduleY >= 0 && moduleX >= 0 && moduleY < matrix.length && moduleX < matrix.length && matrix[moduleY][moduleX];
      const color = isDark ? [16, 58, 105, 255] : [250, 240, 232, 255];
      for (let py = 0; py < scale; py += 1) {
        for (let px = 0; px < scale; px += 1) {
          const targetX = startX + x * scale + px;
          const targetY = startY + y * scale + py;
          const index = (targetY * width + targetX) * 4;
          data[index] = color[0];
          data[index + 1] = color[1];
          data[index + 2] = color[2];
          data[index + 3] = color[3];
        }
      }
    }
  }

  return { data, width, height };
}

function visibleLayer(original = true, inverted = true) {
  return (original ? TARGET_ORIGINAL : 0) | (inverted ? TARGET_INVERTED : 0);
}

async function withFakeCanvas(callback) {
  const originalDocument = globalThis.document;
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      createElement: (tag) => {
        assert.equal(tag, "canvas");
        return {
          width: 0,
          height: 0,
          getContext: () => ({
            imageSmoothingEnabled: false,
            fillStyle: "",
            fillRect() {},
            save() {},
            restore() {}
          }),
          toBlob: (resolve, type) => resolve(new Blob(["png"], { type }))
        };
      }
    }
  });

  try {
    return await callback();
  } finally {
    if (originalDocument) {
      Object.defineProperty(globalThis, "document", { configurable: true, value: originalDocument });
    } else {
      delete globalThis.document;
    }
  }
}

async function withMockLocalStorage(callback) {
  const originalLocalStorage = globalThis.localStorage;
  const store = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => store.get(key) || null,
      setItem: (key, value) => store.set(key, value),
      removeItem: (key) => store.delete(key)
    }
  });

  try {
    return await callback(store);
  } finally {
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, "localStorage", { configurable: true, value: originalLocalStorage });
    } else {
      delete globalThis.localStorage;
    }
  }
}

test("Project keeps the QR matrix immutable from overlapping color layers", () => {
  const symbol = QRCode.create("https://example.com", { errorCorrectionLevel: "M" });
  const matrix = matrixFromSymbol(symbol);
  const dim = matrix.length;

  const project = projectFromExtraction(
    { matrix, confidence: 1, quietZone: 4 },
    { sourceName: "example", decodedText: "https://example.com", paletteColors: ["#76f7d0", "#ffafcc"] }
  );
  project.colorLayers["#ffafcc"][0][0] = true;

  assert.equal(project.version, 6);
  assert.ok(isUlid(project.id));
  assert.equal(project.name, "");
  assert.equal(project.matrix.length, dim);
  assert.equal(project.backgroundColor, "#fff8e8");
  assert.equal(project.matrix[0][0], matrix[0][0]);
  assert.equal(project.baseLayer[0][0], matrix[0][0]);
  assert.notEqual(project.colorLayers["#ffafcc"], project.matrix);
  assert.equal(project.colorLayers["#76f7d0"][0][0], false);
  assert.equal(project.layerTargets["#76f7d0"], TARGET_ORIGINAL);
  assert.deepEqual(project.markers, []);
  assert.equal(project.markersVisible, true);
  assert.ok(scoreQrMatrix(matrix) > 0.9);
});

test("project creation stores source thumbnail metadata", () => {
  const symbol = QRCode.create("thumbnail metadata", { errorCorrectionLevel: "M" });
  const matrix = matrixFromSymbol(symbol);
  const sourceThumbnail = {
    kind: "source-thumbnail",
    mimeType: "image/jpeg",
    width: 64,
    height: 64,
    dataUrl: "data:image/jpeg;base64,abc123",
    capturedAt: "2026-06-29T00:00:00.000Z"
  };

  const project = projectFromExtraction(
    { matrix, confidence: 1, quietZone: 4 },
    { sourceName: "thumb", decodedText: "thumbnail metadata", paletteColors: ["#76f7d0"], sourceThumbnail }
  );

  assert.deepEqual(project.sourceThumbnail, sourceThumbnail);
  assert.equal("originalImage" in project, false);
});

test("project codec stores bitmap layers as compact base64 bits", () => {
  const project = {
    version: 6,
    paletteVersion: 2,
    matrix: [
      [true, false, true],
      [false, true, false],
      [true, false, true]
    ],
    baseLayer: [
      [true, false, true],
      [false, true, false],
      [true, false, true]
    ],
    baseColor: "#17172f",
    backgroundColor: "#ffffff",
    colorLayers: {
      "#76f7d0": [
        [false, true, false],
        [true, false, true],
        [false, true, false]
      ]
    },
    visibleLayers: { "#76f7d0": visibleLayer() },
    layerTargets: { "#76f7d0": TARGET_ORIGINAL },
    markers: [],
    markersVisible: true,
    quietZone: 4,
    sourceThumbnail: {
      kind: "source-thumbnail",
      mimeType: "image/jpeg",
      width: 12,
      height: 12,
      dataUrl: "data:image/jpeg;base64,abc123",
      capturedAt: "2026-06-29T00:00:00.000Z"
    }
  };

  const serialized = serializeProject(project);
  const privateSerialized = serializeProject(project, { includeSourceThumbnail: false });
  const restored = deserializeProject(serialized);

  assert.equal(serialized.bitmapEncoding, "base64-bits-v1");
  assert.equal(serialized.dimension, 3);
  assert.equal("matrix" in serialized, false);
  assert.equal("baseLayer" in serialized, false);
  assert.equal("colorLayers" in serialized, false);
  assert.equal("sourceThumbnail" in serialized, true);
  assert.deepEqual(serialized.sourceThumbnail, project.sourceThumbnail);
  assert.equal(privateSerialized.sourceThumbnail, null);
  assert.deepEqual(restored.matrix, project.matrix);
  assert.deepEqual(restored.baseLayer, project.baseLayer);
  assert.deepEqual(restored.colorLayers, project.colorLayers);
  assert.deepEqual(restored.visibleLayers, project.visibleLayers);
});

test("thumbnail privacy setting persists and sanitizes saved project data", async () => {
  await withMockLocalStorage(() => {
    const project = {
      version: 6,
      paletteVersion: 2,
      matrix: [
        [true, false],
        [false, true]
      ],
      baseLayer: [
        [true, false],
        [false, true]
      ],
      baseColor: "#17172f",
      backgroundColor: "#ffffff",
      colorLayers: {},
      visibleLayers: {},
      layerTargets: {},
      markers: [],
      markersVisible: true,
      quietZone: 4,
      sourceThumbnail: {
        kind: "source-thumbnail",
        mimeType: "image/jpeg",
        width: 12,
        height: 12,
        dataUrl: "data:image/jpeg;base64,abc123",
        capturedAt: "2026-06-29T00:00:00.000Z"
      }
    };

    assert.equal(loadEmbedSourceThumbnailSetting(), true);
    saveEmbedSourceThumbnailSetting(false);
    assert.equal(loadEmbedSourceThumbnailSetting(), false);

    saveLastProject(project);
    removeSavedProjectThumbnail();
    const saved = JSON.parse(localStorage.getItem("qrxel:last-project-v1"));
    assert.equal(saved.sourceThumbnail, null);
  });
});

test("project codec derives base layer from matrix bits", () => {
  const project = {
    version: 6,
    bitmapEncoding: "base64-bits-v1",
    dimension: 3,
    matrixBits: packLayer([
      [true, false, true],
      [false, false, false],
      [true, false, true]
    ]),
    colorLayerBits: {},
    sourceThumbnail: null
  };

  const restored = deserializeProject(project);
  assert.deepEqual(restored.baseLayer, restored.matrix);
  assert.notEqual(restored.baseLayer, restored.matrix);
});

test("bitmap packer round-trips non-byte-aligned layers", () => {
  const layer = [
    [true, false, false],
    [false, true, false],
    [false, false, true]
  ];

  assert.deepEqual(unpackLayer(packLayer(layer), 3), layer);
});

test("inverting polarity preserves existing paint layers", () => {
  const symbol = QRCode.create("invert keeps paint", { errorCorrectionLevel: "M" });
  const matrix = matrixFromSymbol(symbol);
  const project = projectFromExtraction(
    { matrix, confidence: 1, quietZone: 4 },
    { sourceName: "invert", decodedText: "invert keeps paint", paletteColors: ["#76f7d0"] }
  );
  const paintLayer = project.colorLayers["#76f7d0"];
  paintLayer[0][0] = true;
  project.visibleLayers["#76f7d0"] = visibleLayer(false, false);

  invertProjectPolarity(project);

  assert.equal(project.sourceInverted, true);
  assert.equal(project.colorLayers["#76f7d0"], paintLayer);
  assert.equal(project.colorLayers["#76f7d0"][0][0], true);
  assert.deepEqual(project.visibleLayers["#76f7d0"], visibleLayer(false, false));
  assert.equal(project.layerTargets["#76f7d0"], TARGET_ORIGINAL);

  invertProjectPolarity(project);

  assert.equal(project.sourceInverted, false);
  assert.equal(project.backgroundColor, "#fff8e8");
  assert.equal(project.colorLayers["#76f7d0"][0][0], true);
});

test("export filename includes timestamp and decoded QR URL", () => {
  const filename = projectFilename(
    { decodedText: "https://example.com/menu/today?table=7", sourceName: "upload.png" },
    "svg",
    new Date("2026-06-29T01:02:03.456Z")
  );

  assert.equal(filename, "qrxel-20260629-010203z-example-com-menu-today.svg");
});

test("export filename prefers a custom project name", () => {
  const filename = projectFilename(
    { name: "Tiny Duck Sighting", decodedText: "https://example.com/menu/today" },
    "png",
    new Date("2026-06-29T01:02:03.456Z")
  );

  assert.equal(filename, "qrxel-20260629-010203z-tiny-duck-sighting.png");
});

test("share helpers produce Bluesky-ready defaults", () => {
  assert.equal(shareCaption(), "I made a #qrxel");
  assert.equal(shareAltText(), "A colorful pixel-art QR code artwork made with qrxel.");
  assert.deepEqual(socialExportSize(), { width: 1200, height: 1200 });
});

test("current PNG export uses one square render of the current project view", () => {
  const project = {
    matrix: Array.from({ length: 21 }, () => Array.from({ length: 21 }, () => false)),
    quietZone: 4
  };

  assert.deepEqual(currentPngExportSize(project), { width: 2581, height: 2581, scale: 89 });
});

test("Bluesky helpers generate alt text and hashtag facets", () => {
  const project = {
    markersVisible: true,
    visibleLayers: { "#76f7d0": visibleLayer(), "#ff86c8": visibleLayer(false, false) },
    markers: [
      { label: "cat", color: "#76f7d0", target: TARGET_ORIGINAL },
      { label: "moon", color: "#76f7d0", target: TARGET_INVERTED },
      { label: "hidden", color: "#ff86c8" }
    ]
  };
  const facets = tagFacets("I made a #qrxel");

  assert.equal(inputAltText(), "A crisp black-and-white QR code used as the source for a qrxel artwork.");
  assert.match(artworkAltText(project), /cat/);
  assert.match(artworkAltText(project), /moon/);
  assert.match(originalAltText(project), /cat/);
  assert.doesNotMatch(originalAltText(project), /moon/);
  assert.match(invertedAltText(project), /moon/);
  assert.doesNotMatch(invertedAltText(project), /cat/);
  assert.match(layersAltText(project), /cat/);
  assert.match(layersAltText(project), /moon/);
  assert.doesNotMatch(artworkAltText(project), /hidden/);
  assert.deepEqual(facets[0].features[0], { $type: "app.bsky.richtext.facet#tag", tag: "qrxel" });
});

test("Bluesky post embeds original, inverted, layers, and source images with marker alt text", async () => {
  const originalFetch = globalThis.fetch;
  const originalLocalStorage = globalThis.localStorage;
  const store = new Map();
  let uploadCount = 0;
  let postedBody = null;

  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => store.get(key) || null,
      setItem: (key, value) => store.set(key, value),
      removeItem: (key) => store.delete(key)
    }
  });

  globalThis.fetch = async (url, options = {}) => {
    if (url.endsWith("/xrpc/com.atproto.server.refreshSession")) {
      return jsonResponse({ did: "did:plc:qrxel", handle: "qrxel.test", accessJwt: "fresh-access", refreshJwt: "fresh-refresh" });
    }
    if (url.endsWith("/xrpc/com.atproto.repo.uploadBlob")) {
      uploadCount += 1;
      const links = ["original-blob", "inverted-blob", "layers-blob", "source-blob"];
      return jsonResponse({
        blob: {
          $type: "blob",
          ref: { $link: links[uploadCount - 1] },
          mimeType: "image/png",
          size: 12
        }
      });
    }
    if (url.endsWith("/xrpc/com.atproto.repo.createRecord")) {
      postedBody = JSON.parse(options.body);
      return jsonResponse({ uri: "at://did:plc:qrxel/app.bsky.feed.post/abc", cid: "cid" });
    }
    throw new Error(`Unexpected request: ${url}`);
  };

  try {
    await postQrxelToBluesky({
      session: { accessJwt: "old-access", refreshJwt: "old-refresh" },
      caption: "I made a #qrxel",
      images: [
        { key: "original", blob: new Blob(["original"], { type: "image/png" }) },
        { key: "inverted", blob: new Blob(["inverted"], { type: "image/png" }) },
        { key: "layers", blob: new Blob(["layers"], { type: "image/png" }) },
        { key: "source", blob: new Blob(["source"], { type: "image/png" }) }
      ],
      project: {
        markersVisible: true,
        visibleLayers: { "#76f7d0": visibleLayer(), "#ff86c8": visibleLayer(false, false) },
        markers: [
          { label: "cat", color: "#76f7d0", target: TARGET_ORIGINAL },
          { label: "moon", color: "#76f7d0", target: TARGET_INVERTED },
          { label: "hidden", color: "#ff86c8" }
        ]
      }
    });
  } finally {
    globalThis.fetch = originalFetch;
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, "localStorage", { configurable: true, value: originalLocalStorage });
    } else {
      delete globalThis.localStorage;
    }
  }

  const images = postedBody.record.embed.images;
  assert.equal(images[0].image.ref.$link, "original-blob");
  assert.match(images[0].alt, /cat/);
  assert.doesNotMatch(images[0].alt, /moon/);
  assert.doesNotMatch(images[0].alt, /hidden/);
  assert.equal(images[1].image.ref.$link, "inverted-blob");
  assert.match(images[1].alt, /black in the source QR code/);
  assert.match(images[1].alt, /moon/);
  assert.doesNotMatch(images[1].alt, /cat/);
  assert.equal(images[2].image.ref.$link, "layers-blob");
  assert.match(images[2].alt, /all painted color layers/);
  assert.match(images[2].alt, /cat/);
  assert.match(images[2].alt, /moon/);
  assert.equal(images[3].image.ref.$link, "source-blob");
  assert.equal(images[3].alt, inputAltText());
});

test("social variants honor current layer visibility and matrix choices", () => {
  const project = {
    matrix: [
      [true, false],
      [false, true]
    ],
    baseLayer: [
      [true, false],
      [false, true]
    ],
    baseColor: "#17172f",
    backgroundColor: "#fff8e8",
    colorLayers: {
      "#76f7d0": [
        [true, true],
        [false, false]
      ],
      "#ff86c8": [
        [true, true],
        [false, false]
      ],
      "#ffd166": [
        [true, true],
        [false, false]
      ],
      "#8ea1ff": [
        [true, true],
        [false, false]
      ]
    },
    visibleLayers: {
      "#76f7d0": visibleLayer(true, false),
      "#ff86c8": visibleLayer(false, true),
      "#ffd166": visibleLayer(true, true),
      "#8ea1ff": visibleLayer(false, false)
    },
    layerTargets: {
      "#76f7d0": TARGET_ORIGINAL,
      "#ff86c8": TARGET_ORIGINAL,
      "#ffd166": TARGET_ORIGINAL,
      "#8ea1ff": TARGET_ORIGINAL
    },
    markers: [
      { id: "marker-1", x: 1, y: 0, label: "white cat", color: "#76f7d0", target: TARGET_ORIGINAL },
      { id: "marker-2", x: 0, y: 0, label: "black moon", color: "#ff86c8", target: TARGET_INVERTED },
      { id: "marker-3", x: 1, y: 0, label: "both sun", color: "#ffd166", target: TARGET_ORIGINAL },
      { id: "marker-4", x: 0, y: 0, label: "hidden", color: "#8ea1ff", target: TARGET_ORIGINAL }
    ],
    markersVisible: true,
    quietZone: 4
  };

  const originalSvg = makeSvgString(socialProjectVariant(project, "original"));
  assert.match(originalSvg, /fill="#17172f"/);
  assert.match(originalSvg, /x="5" y="4" width="1" height="1" fill="#76f7d0"/);
  assert.doesNotMatch(originalSvg, /x="4" y="4" width="1" height="1" fill="#76f7d0"/);
  assert.doesNotMatch(originalSvg, /fill="#ff86c8"/);
  assert.match(originalSvg, /x="5" y="4" width="1" height="1" fill="#ffd166"/);
  assert.doesNotMatch(originalSvg, /x="4" y="4" width="1" height="1" fill="#ffd166"/);
  assert.doesNotMatch(originalSvg, /fill="#8ea1ff"/);
  assert.match(originalSvg, /white cat/);
  assert.match(originalSvg, /both sun/);
  assert.doesNotMatch(originalSvg, /black moon/);
  assert.doesNotMatch(originalSvg, /hidden/);

  const invertedSvg = makeSvgString(socialProjectVariant(project, "inverted"));
  assert.match(invertedSvg, /fill="#fff8e8"/);
  assert.doesNotMatch(invertedSvg, /fill="#76f7d0"/);
  assert.match(invertedSvg, /x="4" y="4" width="1" height="1" fill="#ff86c8"/);
  assert.doesNotMatch(invertedSvg, /x="5" y="4" width="1" height="1" fill="#ff86c8"/);
  assert.match(invertedSvg, /x="4" y="4" width="1" height="1" fill="#ffd166"/);
  assert.doesNotMatch(invertedSvg, /x="5" y="4" width="1" height="1" fill="#ffd166"/);
  assert.doesNotMatch(invertedSvg, /fill="#8ea1ff"/);
  assert.match(invertedSvg, /black moon/);
  assert.doesNotMatch(invertedSvg, /white cat/);
  assert.doesNotMatch(invertedSvg, /both sun/);

  const layersSvg = makeSvgString(socialProjectVariant(project, "layers"));
  assert.match(layersSvg, /<rect width="100%" height="100%" fill="#080913"\/>/);
  assert.doesNotMatch(layersSvg, /fill="#17172f"/);
  assert.match(layersSvg, /x="5" y="4" width="1" height="1" fill="#76f7d0"/);
  assert.doesNotMatch(layersSvg, /x="4" y="4" width="1" height="1" fill="#76f7d0"/);
  assert.match(layersSvg, /x="4" y="4" width="1" height="1" fill="#ff86c8"/);
  assert.doesNotMatch(layersSvg, /x="5" y="4" width="1" height="1" fill="#ff86c8"/);
  assert.match(layersSvg, /x="4" y="4" width="1" height="1" fill="#ffd166"/);
  assert.match(layersSvg, /x="5" y="4" width="1" height="1" fill="#ffd166"/);
  assert.doesNotMatch(layersSvg, /fill="#8ea1ff"/);
  assert.match(layersSvg, /white cat/);
  assert.match(layersSvg, /black moon/);
  assert.match(layersSvg, /both sun/);
  assert.doesNotMatch(layersSvg, /hidden/);
});

test("social variants with no visible artwork content can be omitted", () => {
  const project = {
    matrix: [
      [true, false],
      [false, true]
    ],
    baseLayer: [
      [true, false],
      [false, true]
    ],
    baseColor: "#17172f",
    backgroundColor: "#fff8e8",
    colorLayers: {
      "#76f7d0": [
        [false, true],
        [false, false]
      ],
      "#ff86c8": [
        [true, false],
        [false, false]
      ],
      "#8ea1ff": [
        [true, true],
        [false, false]
      ]
    },
    visibleLayers: {
      "#76f7d0": visibleLayer(true, false),
      "#ff86c8": visibleLayer(false, false),
      "#8ea1ff": visibleLayer(false, false)
    },
    layerTargets: {
      "#76f7d0": TARGET_ORIGINAL,
      "#ff86c8": TARGET_ORIGINAL,
      "#8ea1ff": TARGET_ORIGINAL
    },
    markers: [
      { id: "marker-1", x: 0, y: 0, label: "hidden marker", color: "#8ea1ff", target: TARGET_INVERTED }
    ],
    markersVisible: true,
    quietZone: 4
  };

  assert.equal(socialVariantHasContent(project, "original"), true);
  assert.equal(socialVariantHasContent(project, "inverted"), false);
  assert.equal(socialVariantHasContent(project, "layers"), true);
  assert.equal(socialVariantHasContent(project, "source"), true);

  project.visibleLayers["#ff86c8"] = visibleLayer(false, true);
  assert.equal(socialVariantHasContent(project, "inverted"), true);

  project.visibleLayers["#ff86c8"] = visibleLayer(false, false);
  project.visibleLayers["#8ea1ff"] = visibleLayer(false, true);
  assert.equal(socialVariantHasContent(project, "inverted"), true);
});

test("share payload omits social images without visible artwork content", async () => {
  const project = {
    matrix: [
      [true, false],
      [false, true]
    ],
    baseLayer: [
      [true, false],
      [false, true]
    ],
    baseColor: "#17172f",
    backgroundColor: "#fff8e8",
    colorLayers: {
      "#76f7d0": [
        [false, true],
        [false, false]
      ],
      "#ff86c8": [
        [true, false],
        [false, false]
      ]
    },
    visibleLayers: {
      "#76f7d0": visibleLayer(true, false),
      "#ff86c8": visibleLayer(false, false)
    },
    layerTargets: {
      "#76f7d0": TARGET_ORIGINAL,
      "#ff86c8": TARGET_ORIGINAL
    },
    markers: [],
    markersVisible: true,
    quietZone: 4,
    decodedText: "https://example.com/share",
    sourceName: "share.png"
  };

  await withFakeCanvas(async () => {
    const originalOnly = await prepareSharePayload(project, new Date("2026-06-29T03:04:05.000Z"));
    assert.deepEqual(originalOnly.images.map((image) => image.key), ["original", "layers", "source"]);
    assert.deepEqual(originalOnly.files.map((file) => file.name), [
      "qrxel-20260629-030405z-example-com-share-original.png",
      "qrxel-20260629-030405z-example-com-share-layers.png",
      "qrxel-20260629-030405z-example-com-share-source.png"
    ]);
    assert.equal(originalOnly.invertedBlob, null);

    project.visibleLayers["#ff86c8"] = visibleLayer(false, true);
    const withInverted = await prepareSharePayload(project, new Date("2026-06-29T03:04:05.000Z"));
    assert.deepEqual(withInverted.images.map((image) => image.key), ["original", "inverted", "layers", "source"]);
  });
});

test("jsQR plus sampler extracts an exact generated module matrix", () => {
  const symbol = QRCode.create("little pixel clouds", { errorCorrectionLevel: "M" });
  const expected = matrixFromSymbol(symbol);
  const imageData = rgbaFromMatrix(expected);
  const code = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: "attemptBoth" });

  assert.ok(code);
  const extraction = extractQrMatrix(imageData, code.location, { version: code.version });
  assert.equal(extraction.dimension, expected.length);
  assert.deepEqual(extraction.matrix, expected);
});

test("sampler detects inverted light-on-dark QR sources", () => {
  const symbol = QRCode.create("white on black pixel cloud", { errorCorrectionLevel: "M" });
  const expected = matrixFromSymbol(symbol);
  const imageData = rgbaFromMatrix(expected, 12, 4, true);
  const code = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: "attemptBoth" });

  assert.ok(code);
  const extraction = extractQrMatrix(imageData, code.location, { version: code.version });
  const project = projectFromExtraction(extraction, {
    sourceName: "inverted",
    decodedText: code.data || "",
    inkColor: "#17172f",
    paperColor: "#fff8e8",
    paletteColors: ["#76f7d0"]
  });

  assert.deepEqual(extraction.matrix, expected);
  assert.equal(extraction.sourceInverted, true);
  assert.equal(project.sourceInverted, true);
  assert.equal(project.backgroundColor, "#17172f");
  assert.equal(project.baseColor, "#fff8e8");
  assert.equal(project.baseLayer[0][0], expected[0][0]);
  assert.equal(project.colorLayers["#76f7d0"][0][0], false);
  assert.equal(project.layerTargets["#76f7d0"], TARGET_ORIGINAL);
});

test("version-aware extraction preserves finder pattern geometry", () => {
  const symbol = QRCode.create("https://example.com/offset-menu.pdf", { errorCorrectionLevel: "M" });
  const expected = matrixFromSymbol(symbol);
  const imageData = photoLikeImageWithQr(expected);
  const code = findQrCode(imageData);
  const extraction = extractQrMatrix(imageData, code.location, { version: code.version });

  for (let y = 0; y < 7; y += 1) {
    for (let x = 0; x < 7; x += 1) {
      assert.equal(extraction.matrix[y][x], expected[y][x]);
    }
  }
});

test("multi-pass scanner finds an off-center light QR in a larger photo-like image", () => {
  const symbol = QRCode.create("https://example.com/menu.pdf", { errorCorrectionLevel: "M" });
  const expected = matrixFromSymbol(symbol);
  const imageData = photoLikeImageWithQr(expected);
  const code = findQrCode(imageData);

  assert.ok(code);
  assert.equal(code.data, "https://example.com/menu.pdf");
  const extraction = extractQrMatrix(imageData, code.location, { version: code.version });
  assert.equal(extraction.dimension, expected.length);
  assert.ok(extraction.confidence > 0.7);
});

test("SVG export preserves crisp module rectangles and quiet zone", () => {
  const matrix = [
    [true, false],
    [false, true]
  ];
  const project = {
    matrix,
    baseLayer: [
      [false, false],
      [false, false]
    ],
    baseColor: "#17172f",
    backgroundColor: "#ffffff",
    colorLayers: {
      "#1f2937": [
        [true, false],
        [false, false]
      ],
      "#a8dadc": [
        [false, false],
        [false, true]
      ]
    },
    visibleLayers: {
      "#1f2937": visibleLayer(),
      "#a8dadc": visibleLayer()
    },
    layerTargets: {
      "#1f2937": TARGET_ORIGINAL,
      "#a8dadc": TARGET_ORIGINAL
    },
    quietZone: 4
  };

  const svg = makeSvgString(project);
  assert.match(svg, /viewBox="0 0 10 10"/);
  assert.match(svg, /shape-rendering="crispEdges"/);
  assert.match(svg, /x="4" y="4"/);
  assert.match(svg, /x="5" y="5"/);
});

test("SVG export includes marker labels as overlay callouts", () => {
  const project = {
    matrix: [
      [true, false],
      [false, true]
    ],
    baseLayer: [
      [false, false],
      [false, false]
    ],
    baseColor: "#17172f",
    backgroundColor: "#ffffff",
    colorLayers: {
      "#76f7d0": [
        [true, false],
        [false, false]
      ]
    },
    visibleLayers: {
      "#76f7d0": visibleLayer()
    },
    layerTargets: {
      "#76f7d0": TARGET_ORIGINAL
    },
    markers: [
      { id: "marker-1", x: 0, y: 0, label: "cat & road", color: "#76f7d0" }
    ],
    quietZone: 4
  };

  const svg = makeSvgString(project);
  assert.match(svg, /class="qrxel-markers"/);
  assert.match(svg, /cat &amp; road/);
  assert.match(svg, /stroke="#418575"/);
  assert.match(svg, /fill="#76f7d0" stroke="#080913"/);
  assert.ok(svg.indexOf('fill="#76f7d0"') < svg.indexOf("qrxel-markers"));
});

test("marker export follows marker and layer visibility", () => {
  const project = {
    matrix: [
      [true, false],
      [false, true]
    ],
    baseLayer: [
      [false, false],
      [false, false]
    ],
    baseColor: "#17172f",
    backgroundColor: "#ffffff",
    colorLayers: {
      "#76f7d0": [
        [true, false],
        [false, false]
      ]
    },
    visibleLayers: {
      "#76f7d0": visibleLayer(false, false)
    },
    layerTargets: {
      "#76f7d0": TARGET_ORIGINAL
    },
    markers: [
      { id: "marker-1", x: 0, y: 0, label: "cat", color: "#76f7d0", target: TARGET_ORIGINAL },
      { id: "marker-2", x: 1, y: 1, label: "moon", color: "#76f7d0", target: TARGET_INVERTED }
    ],
    markersVisible: true,
    quietZone: 4
  };

  assert.doesNotMatch(makeSvgString(project), /cat/);
  assert.doesNotMatch(makeSvgString(project), /moon/);

  project.visibleLayers["#76f7d0"] = visibleLayer(true, false);
  assert.match(makeSvgString(project), /cat/);
  assert.doesNotMatch(makeSvgString(project), /moon/);

  project.visibleLayers["#76f7d0"] = visibleLayer(false, true);
  assert.doesNotMatch(makeSvgString(project), /cat/);
  assert.match(makeSvgString(project), /moon/);

  project.markersVisible = false;
  assert.doesNotMatch(makeSvgString(project), /moon/);
});

test("social inverted export uses black-side markers", () => {
  const project = {
    matrix: [
      [true, false],
      [false, true]
    ],
    baseLayer: [
      [true, false],
      [false, true]
    ],
    baseColor: "#17172f",
    backgroundColor: "#fff8e8",
    colorLayers: {
      "#76f7d0": [
        [true, true],
        [false, false]
      ]
    },
    visibleLayers: {
      "#76f7d0": visibleLayer()
    },
    layerTargets: {
      "#76f7d0": TARGET_ORIGINAL
    },
    markers: [
      { id: "marker-1", x: 1, y: 0, label: "cat", color: "#76f7d0", target: TARGET_ORIGINAL },
      { id: "marker-2", x: 0, y: 0, label: "moon", color: "#76f7d0", target: TARGET_INVERTED }
    ],
    markersVisible: true,
    quietZone: 4
  };

  const originalSvg = makeSvgString(socialProjectVariant(project, "original"));
  assert.match(originalSvg, /cat/);
  assert.doesNotMatch(originalSvg, /moon/);

  const invertedSvg = makeSvgString(socialProjectVariant(project, "inverted"));
  assert.match(invertedSvg, /moon/);
  assert.doesNotMatch(invertedSvg, /cat/);
});

test("hidden color layers are omitted from SVG export", () => {
  const project = {
    matrix: [
      [true, true],
      [false, true]
    ],
    baseLayer: [
      [false, false],
      [false, false]
    ],
    baseColor: "#17172f",
    backgroundColor: "#ffffff",
    colorLayers: {
      "#17172f": [
        [true, false],
        [false, false]
      ],
      "#76f7d0": [
        [false, true],
        [false, true]
      ]
    },
    visibleLayers: {
      "#17172f": visibleLayer(),
      "#76f7d0": visibleLayer(false, false)
    },
    layerTargets: {
      "#17172f": TARGET_ORIGINAL,
      "#76f7d0": TARGET_ORIGINAL
    },
    quietZone: 4
  };

  const svg = makeSvgString(project);
  assert.match(svg, /fill="#17172f"/);
  assert.doesNotMatch(svg, /fill="#76f7d0"/);
});

test("SVG export can hide one color layer side inferred from the matrix", () => {
  const project = {
    matrix: [
      [true, false],
      [false, false]
    ],
    baseLayer: [
      [false, false],
      [false, false]
    ],
    baseColor: "#17172f",
    backgroundColor: "#ffffff",
    colorLayers: {
      "#76f7d0": [
        [true, true],
        [false, false]
      ]
    },
    visibleLayers: {
      "#76f7d0": visibleLayer(true, false)
    },
    layerTargets: {
      "#76f7d0": TARGET_ORIGINAL
    },
    quietZone: 4
  };

  const svg = makeSvgString(project);
  assert.doesNotMatch(svg, /x="4" y="4" width="1" height="1" fill="#76f7d0"/);
  assert.match(svg, /x="5" y="4" width="1" height="1" fill="#76f7d0"/);
});

test("overlapping color layers can occupy the same module", () => {
  const project = {
    matrix: [
      [true, false],
      [false, true]
    ],
    baseLayer: [
      [false, false],
      [false, false]
    ],
    baseColor: "#17172f",
    backgroundColor: "#ffffff",
    colorLayers: {
      "#17172f": [
        [true, false],
        [false, false]
      ],
      "#76f7d0": [
        [true, false],
        [false, false]
      ]
    },
    visibleLayers: {
      "#17172f": visibleLayer(),
      "#76f7d0": visibleLayer()
    },
    layerTargets: {
      "#17172f": TARGET_ORIGINAL,
      "#76f7d0": TARGET_ORIGINAL
    },
    quietZone: 4
  };

  const svg = makeSvgString(project);
  assert.match(svg, /fill="#17172f"/);
  assert.match(svg, /fill="#76f7d0"/);
  assert.equal((svg.match(/x="4" y="4"/g) || []).length, 2);
});

test("base layer exports below paint layers", () => {
  const project = {
    matrix: [
      [true, false],
      [false, false]
    ],
    baseLayer: [
      [true, false],
      [false, false]
    ],
    baseColor: "#fff8e8",
    backgroundColor: "#17172f",
    colorLayers: {
      "#76f7d0": [
        [true, false],
        [false, false]
      ]
    },
    visibleLayers: {
      "#76f7d0": visibleLayer()
    },
    layerTargets: {
      "#76f7d0": TARGET_ORIGINAL
    },
    quietZone: 4
  };

  const svg = makeSvgString(project);
  assert.ok(svg.indexOf('fill="#fff8e8"') < svg.indexOf('fill="#76f7d0"'));

  project.baseVisible = false;
  const hiddenBaseSvg = makeSvgString(project);
  assert.match(hiddenBaseSvg, /<rect width="100%" height="100%" fill="#080913"\/>/);
  assert.doesNotMatch(hiddenBaseSvg, /fill="#fff8e8"/);
  assert.match(hiddenBaseSvg, /fill="#76f7d0"/);
});
