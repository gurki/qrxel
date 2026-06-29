import { TARGET_ORIGINAL, VISIBILITY_BOTH } from "../layer-state.js";
import { generateUlid } from "../ulid.js";

const quietZone = 4;
const warpSize = 1024;
const sampleOffsets = [
  [0.5, 0.5],
  [0.34, 0.34],
  [0.66, 0.34],
  [0.34, 0.66],
  [0.66, 0.66]
];

export function extractQrMatrix(imageData, location, options = {}) {
  let best = null;
  const dimensions = options.version ? [17 + options.version * 4] : qrDimensions();

  for (const dim of dimensions) {
    const transformed = sampleMatrixFromQrTransform(imageData, location, dim);
    if (transformed) {
      for (const candidate of transformed) {
        const score = scoreQrMatrix(candidate.matrix);
        if (!best || score > best.score) {
          best = {
            matrix: candidate.matrix,
            dimension: dim,
            score,
            source: "pattern-transform",
            sourceInverted: candidate.sourceInverted
          };
        }
      }
    }
  }

  const corners = cornersFromLocation(location);
  const gray = warpToGray(imageData, corners, warpSize);
  const threshold = otsuThreshold(gray);
  const thresholds = thresholdCandidates(gray, threshold);
  const scales = options.version ? [0.94, 0.965, 0.985, 1, 1.015, 1.035, 1.06] : [0.985, 1, 1.015, 1.03];
  const offsets = options.version ? [-0.24, -0.16, -0.08, 0, 0.08, 0.16, 0.24] : [0];

  for (const dim of dimensions) {
    for (const candidateThreshold of thresholds) {
      for (const scale of scales) {
        for (const offsetY of offsets) {
          for (const offsetX of offsets) {
            for (const sourceInverted of [false, true]) {
              const matrix = sampleMatrix(gray, warpSize, candidateThreshold, dim, scale, offsetX, offsetY, sourceInverted);
              const score = scoreQrMatrix(matrix);
              if (!best || score > best.score) {
                best = { matrix, dimension: dim, score, scale, threshold: candidateThreshold, offsetX, offsetY, sourceInverted };
              }
            }
          }
        }
      }
    }
  }

  if (!best || best.score < 0.7) {
    throw new Error("QR found, but the module grid was unclear.");
  }

  return {
    matrix: best.matrix,
    dimension: best.dimension,
    confidence: Math.min(1, Math.max(0, best.score)),
    quietZone,
    sourceInverted: Boolean(best.sourceInverted)
  };
}

function sampleMatrixFromQrTransform(imageData, location, dim) {
  if (!location?.topLeftFinderPattern || !location?.topRightFinderPattern || !location?.bottomLeftFinderPattern || !location?.bottomRightAlignmentPattern) {
    return null;
  }

  const qToS = quadrilateralToSquare(
    { x: 3.5, y: 3.5 },
    { x: dim - 3.5, y: 3.5 },
    { x: dim - 6.5, y: dim - 6.5 },
    { x: 3.5, y: dim - 3.5 }
  );
  const sToQ = squareToQuadrilateral(
    location.topLeftFinderPattern,
    location.topRightFinderPattern,
    location.bottomRightAlignmentPattern,
    location.bottomLeftFinderPattern
  );
  const transform = times(sToQ, qToS);
  const samples = [];

  for (let y = 0; y < dim; y += 1) {
    for (let x = 0; x < dim; x += 1) {
      const point = mapTransform(transform, x + 0.5, y + 0.5);
      samples.push(sampleGray(imageData.data, imageData.width, imageData.height, point.x, point.y));
    }
  }

  const thresholds = thresholdCandidates(samples, otsuThreshold(samples));
  const candidates = [];
  for (const threshold of thresholds) {
    for (const sourceInverted of [false, true]) {
      const matrix = [];
      let index = 0;
      for (let y = 0; y < dim; y += 1) {
        const row = [];
        for (let x = 0; x < dim; x += 1) {
          const value = samples[index];
          row.push(sourceInverted ? value >= threshold : value <= threshold);
          index += 1;
        }
        matrix.push(row);
      }
      candidates.push({ matrix, sourceInverted });
    }
  }

  return candidates;
}

export function projectFromExtraction(extraction, metadata) {
  const now = new Date().toISOString();
  const matrix = extraction.matrix.map((row) => row.map(Boolean));
  const sourceInverted = Boolean(extraction.sourceInverted);
  const inkColor = metadata.inkColor || "#17172f";
  const paperColor = metadata.paperColor || "#fff8e8";
  const backgroundColor = sourceInverted ? inkColor : paperColor;
  const baseColor = sourceInverted ? paperColor : inkColor;
  const colorLayers = Object.fromEntries((metadata.paletteColors || []).map((color) => [
    color,
    matrix.map((row) => row.map(() => false))
  ]));

  return {
    version: 6,
    id: generateUlid(),
    name: metadata.name || "",
    paletteVersion: metadata.paletteVersion || 1,
    matrix,
    baseLayer: matrix.map((row) => row.map(Boolean)),
    baseColor,
    colorLayers,
    layerTargets: Object.fromEntries((metadata.paletteColors || []).map((color) => [color, TARGET_ORIGINAL])),
    visibleLayers: Object.fromEntries((metadata.paletteColors || []).map((color) => [color, VISIBILITY_BOTH])),
    markers: [],
    markersVisible: true,
    sourceInverted,
    backgroundColor,
    quietZone: extraction.quietZone,
    confidence: extraction.confidence,
    decodedText: metadata.decodedText || "",
    sourceName: metadata.sourceName || "qr-code",
    sourceThumbnail: metadata.sourceThumbnail || null,
    createdAt: now,
    savedAt: now
  };
}

export function cornersFromLocation(location) {
  if (!location?.topLeftCorner || !location?.topRightCorner || !location?.bottomRightCorner || !location?.bottomLeftCorner) {
    throw new Error("QR location is missing corner points.");
  }
  return [
    location.topLeftCorner,
    location.topRightCorner,
    location.bottomRightCorner,
    location.bottomLeftCorner
  ].map((point) => ({ x: point.x, y: point.y }));
}

export function warpToGray(imageData, corners, size = warpSize) {
  const h = homographyFromUnitSquare(corners);
  const output = new Uint8ClampedArray(size * size);
  for (let y = 0; y < size; y += 1) {
    const v = y / (size - 1);
    for (let x = 0; x < size; x += 1) {
      const u = x / (size - 1);
      const denom = h[6] * u + h[7] * v + 1;
      const sx = (h[0] * u + h[1] * v + h[2]) / denom;
      const sy = (h[3] * u + h[4] * v + h[5]) / denom;
      output[y * size + x] = sampleGray(imageData.data, imageData.width, imageData.height, sx, sy);
    }
  }
  return output;
}

export function sampleMatrix(gray, size, threshold, dim, scale = 1, offsetX = 0, offsetY = 0, sourceInverted = false) {
  const matrix = [];
  for (let y = 0; y < dim; y += 1) {
    const row = [];
    for (let x = 0; x < dim; x += 1) {
      let darkSamples = 0;
      for (const [ox, oy] of sampleOffsets) {
        const normalizedX = 0.5 + (((x + ox + offsetX) / dim) - 0.5) * scale;
        const normalizedY = 0.5 + (((y + oy + offsetY) / dim) - 0.5) * scale;
        const px = Math.max(0, Math.min(size - 1, Math.round(normalizedX * (size - 1))));
        const py = Math.max(0, Math.min(size - 1, Math.round(normalizedY * (size - 1))));
        const value = gray[py * size + px];
        if (sourceInverted ? value >= threshold : value <= threshold) darkSamples += 1;
      }
      row.push(darkSamples >= Math.ceil(sampleOffsets.length / 2));
    }
    matrix.push(row);
  }
  return matrix;
}

function qrDimensions() {
  const dimensions = [];
  for (let dim = 21; dim <= 177; dim += 4) dimensions.push(dim);
  return dimensions;
}

export function scoreQrMatrix(matrix) {
  const dim = matrix.length;
  let score = 0;
  let total = 0;
  const add = (actual, expected, weight = 1) => {
    total += weight;
    if (actual === expected) score += weight;
  };
  const finder = (y0, x0) => {
    for (let y = 0; y < 7; y += 1) {
      for (let x = 0; x < 7; x += 1) {
        const edge = x === 0 || y === 0 || x === 6 || y === 6;
        const center = x >= 2 && x <= 4 && y >= 2 && y <= 4;
        add(matrix[y0 + y]?.[x0 + x], edge || center, 3);
      }
    }
  };

  finder(0, 0);
  finder(0, dim - 7);
  finder(dim - 7, 0);

  for (let i = 8; i < dim - 8; i += 1) {
    add(matrix[6][i], i % 2 === 0, 2);
    add(matrix[i][6], i % 2 === 0, 2);
  }

  for (let i = 0; i < 8; i += 1) {
    add(matrix[7][i], false, 1.5);
    add(matrix[i][7], false, 1.5);
    add(matrix[7][dim - 1 - i], false, 1.5);
    add(matrix[i][dim - 8], false, 1.5);
    add(matrix[dim - 8][i], false, 1.5);
    add(matrix[dim - 1 - i][7], false, 1.5);
  }

  const darkRatio = matrix.flat().filter(Boolean).length / (dim * dim);
  const ratioPenalty = Math.max(0, Math.abs(darkRatio - 0.5) - 0.18) * 0.6;
  return Math.max(0, score / total - ratioPenalty);
}

export function otsuThreshold(gray) {
  const hist = new Array(256).fill(0);
  for (const value of gray) hist[value] += 1;

  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i += 1) sum += i * hist[i];

  let sumB = 0;
  let weightB = 0;
  let maxVariance = -1;
  let threshold = 128;
  for (let i = 0; i < 256; i += 1) {
    weightB += hist[i];
    if (!weightB) continue;
    const weightF = total - weightB;
    if (!weightF) break;
    sumB += i * hist[i];
    const meanB = sumB / weightB;
    const meanF = (sum - sumB) / weightF;
    const variance = weightB * weightF * (meanB - meanF) ** 2;
    if (variance > maxVariance) {
      maxVariance = variance;
      threshold = i;
    }
  }
  return threshold;
}

function thresholdCandidates(gray, otsu) {
  let min = 255;
  let max = 0;
  for (const value of gray) {
    if (value < min) min = value;
    if (value > max) max = value;
  }

  const midpoint = Math.round((min + max) / 2);
  const candidates = [otsu, midpoint, otsu - 36, otsu - 20, otsu + 20, otsu + 36];
  return [...new Set(candidates.map((value) => Math.max(0, Math.min(255, Math.round(value)))))];
}

function homographyFromUnitSquare(corners) {
  const src = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1]
  ];
  const matrix = [];
  for (let i = 0; i < 4; i += 1) {
    const [u, v] = src[i];
    const { x, y } = corners[i];
    matrix.push([u, v, 1, 0, 0, 0, -u * x, -v * x, x]);
    matrix.push([0, 0, 0, u, v, 1, -u * y, -v * y, y]);
  }
  return solveLinearSystem(matrix);
}

function solveLinearSystem(matrix) {
  const n = 8;
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) {
      if (Math.abs(matrix[row][col]) > Math.abs(matrix[pivot][col])) pivot = row;
    }
    [matrix[col], matrix[pivot]] = [matrix[pivot], matrix[col]];
    const divisor = matrix[col][col] || 1e-12;
    for (let j = col; j <= n; j += 1) matrix[col][j] /= divisor;
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = matrix[row][col];
      for (let j = col; j <= n; j += 1) matrix[row][j] -= factor * matrix[col][j];
    }
  }
  return matrix.map((row) => row[n]);
}

function sampleGray(data, width, height, x, y) {
  const x0 = Math.max(0, Math.min(width - 1, Math.round(x)));
  const y0 = Math.max(0, Math.min(height - 1, Math.round(y)));
  const index = (y0 * width + x0) * 4;
  return Math.round(data[index] * 0.2126 + data[index + 1] * 0.7152 + data[index + 2] * 0.0722);
}

function squareToQuadrilateral(p1, p2, p3, p4) {
  const dx3 = p1.x - p2.x + p3.x - p4.x;
  const dy3 = p1.y - p2.y + p3.y - p4.y;
  if (dx3 === 0 && dy3 === 0) {
    return {
      a11: p2.x - p1.x,
      a12: p2.y - p1.y,
      a13: 0,
      a21: p3.x - p2.x,
      a22: p3.y - p2.y,
      a23: 0,
      a31: p1.x,
      a32: p1.y,
      a33: 1
    };
  }

  const dx1 = p2.x - p3.x;
  const dx2 = p4.x - p3.x;
  const dy1 = p2.y - p3.y;
  const dy2 = p4.y - p3.y;
  const denominator = dx1 * dy2 - dx2 * dy1;
  const a13 = (dx3 * dy2 - dx2 * dy3) / denominator;
  const a23 = (dx1 * dy3 - dx3 * dy1) / denominator;

  return {
    a11: p2.x - p1.x + a13 * p2.x,
    a12: p2.y - p1.y + a13 * p2.y,
    a13,
    a21: p4.x - p1.x + a23 * p4.x,
    a22: p4.y - p1.y + a23 * p4.y,
    a23,
    a31: p1.x,
    a32: p1.y,
    a33: 1
  };
}

function quadrilateralToSquare(p1, p2, p3, p4) {
  const sToQ = squareToQuadrilateral(p1, p2, p3, p4);
  return {
    a11: sToQ.a22 * sToQ.a33 - sToQ.a23 * sToQ.a32,
    a12: sToQ.a13 * sToQ.a32 - sToQ.a12 * sToQ.a33,
    a13: sToQ.a12 * sToQ.a23 - sToQ.a13 * sToQ.a22,
    a21: sToQ.a23 * sToQ.a31 - sToQ.a21 * sToQ.a33,
    a22: sToQ.a11 * sToQ.a33 - sToQ.a13 * sToQ.a31,
    a23: sToQ.a13 * sToQ.a21 - sToQ.a11 * sToQ.a23,
    a31: sToQ.a21 * sToQ.a32 - sToQ.a22 * sToQ.a31,
    a32: sToQ.a12 * sToQ.a31 - sToQ.a11 * sToQ.a32,
    a33: sToQ.a11 * sToQ.a22 - sToQ.a12 * sToQ.a21
  };
}

function times(a, b) {
  return {
    a11: a.a11 * b.a11 + a.a21 * b.a12 + a.a31 * b.a13,
    a12: a.a12 * b.a11 + a.a22 * b.a12 + a.a32 * b.a13,
    a13: a.a13 * b.a11 + a.a23 * b.a12 + a.a33 * b.a13,
    a21: a.a11 * b.a21 + a.a21 * b.a22 + a.a31 * b.a23,
    a22: a.a12 * b.a21 + a.a22 * b.a22 + a.a32 * b.a23,
    a23: a.a13 * b.a21 + a.a23 * b.a22 + a.a33 * b.a23,
    a31: a.a11 * b.a31 + a.a21 * b.a32 + a.a31 * b.a33,
    a32: a.a12 * b.a31 + a.a22 * b.a32 + a.a32 * b.a33,
    a33: a.a13 * b.a31 + a.a23 * b.a32 + a.a33 * b.a33
  };
}

function mapTransform(transform, x, y) {
  const denominator = transform.a13 * x + transform.a23 * y + transform.a33;
  return {
    x: (transform.a11 * x + transform.a21 * y + transform.a31) / denominator,
    y: (transform.a12 * x + transform.a22 * y + transform.a32) / denominator
  };
}
