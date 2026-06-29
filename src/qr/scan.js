import jsQR from "jsqr";

const defaultOptions = {
  fullScanMaxSide: 3200,
  tileMaxSide: 1500,
  windowMaxSide: 1800,
  tileGridSizes: [2, 3],
  tileOverlap: 0.22,
  windowFractions: [0.55, 0.7, 0.85],
  windowOverlap: 0.42
};

export function findQrCode(imageData, options = {}) {
  const config = { ...defaultOptions, ...options };
  let fallback = null;
  const full = scaleImageData(imageData, config.fullScanMaxSide);
  const fullResult = scanAttempt(full);
  if (fullResult && isUsefulResult(fullResult)) return mapResult(fullResult, full.transform);
  if (fullResult) fallback = mapResult(fullResult, full.transform);

  for (const grid of config.tileGridSizes) {
    for (const tile of makeTiles(imageData, grid, config.tileOverlap)) {
      const scaledTile = scaleImageData(tile.imageData, config.tileMaxSide);
      const result = scanAttempt(scaledTile);
      if (result) {
        const mapped = mapResult(mapResult(result, scaledTile.transform), tile.transform);
        if (isUsefulResult(result)) return mapped;
        fallback = fallback || mapped;
      }
    }
  }

  for (const windowCrop of makeSquareWindows(imageData, config.windowFractions, config.windowOverlap)) {
    const scaledWindow = scaleImageData(windowCrop.imageData, config.windowMaxSide);
    const result = scanAttempt(scaledWindow);
    if (result) {
      const mapped = mapResult(mapResult(result, scaledWindow.transform), windowCrop.transform);
      if (isUsefulResult(result)) return mapped;
      fallback = fallback || mapped;
    }
  }

  return fallback;
}

export function makeSquareWindows(imageData, fractions, overlap) {
  const windows = [];
  const minSide = Math.min(imageData.width, imageData.height);
  const seen = new Set();

  for (const fraction of fractions) {
    const side = Math.round(minSide * fraction);
    const step = Math.max(1, Math.round(side * (1 - overlap)));
    const xs = positionsForSide(imageData.width, side, step);
    const ys = positionsForSide(imageData.height, side, step);

    for (const y of ys) {
      for (const x of xs) {
        const key = `${x}:${y}:${side}`;
        if (seen.has(key)) continue;
        seen.add(key);
        windows.push({
          imageData: cropImageData(imageData, x, y, side, side),
          transform: { x, y, scale: 1 }
        });
      }
    }
  }

  return windows;
}

export function scanAttempt(imageData) {
  return jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: "attemptBoth" });
}

export function scaleImageData(imageData, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(imageData.width, imageData.height));
  if (scale === 1) {
    return {
      data: imageData.data,
      width: imageData.width,
      height: imageData.height,
      transform: { x: 0, y: 0, scale: 1 }
    };
  }

  const width = Math.max(1, Math.round(imageData.width * scale));
  const height = Math.max(1, Math.round(imageData.height * scale));
  const data = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(imageData.height - 1, Math.round(y / scale));
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(imageData.width - 1, Math.round(x / scale));
      const sourceIndex = (sourceY * imageData.width + sourceX) * 4;
      const targetIndex = (y * width + x) * 4;
      data[targetIndex] = imageData.data[sourceIndex];
      data[targetIndex + 1] = imageData.data[sourceIndex + 1];
      data[targetIndex + 2] = imageData.data[sourceIndex + 2];
      data[targetIndex + 3] = imageData.data[sourceIndex + 3];
    }
  }

  return {
    data,
    width,
    height,
    transform: { x: 0, y: 0, scale }
  };
}

export function makeTiles(imageData, grid, overlap) {
  const tiles = [];
  const stepX = imageData.width / grid;
  const stepY = imageData.height / grid;
  const overlapX = stepX * overlap;
  const overlapY = stepY * overlap;

  for (let row = 0; row < grid; row += 1) {
    for (let col = 0; col < grid; col += 1) {
      const x = Math.max(0, Math.floor(col * stepX - overlapX));
      const y = Math.max(0, Math.floor(row * stepY - overlapY));
      const right = Math.min(imageData.width, Math.ceil((col + 1) * stepX + overlapX));
      const bottom = Math.min(imageData.height, Math.ceil((row + 1) * stepY + overlapY));
      tiles.push({
        imageData: cropImageData(imageData, x, y, right - x, bottom - y),
        transform: { x, y, scale: 1 }
      });
    }
  }

  return tiles;
}

export function cropImageData(imageData, x, y, width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    const sourceStart = ((y + row) * imageData.width + x) * 4;
    const targetStart = row * width * 4;
    data.set(imageData.data.subarray(sourceStart, sourceStart + width * 4), targetStart);
  }
  return { data, width, height };
}

function mapResult(result, transform) {
  const mapPoint = (point) => ({
    x: point.x / transform.scale + transform.x,
    y: point.y / transform.scale + transform.y
  });

  return {
    ...result,
    location: Object.fromEntries(
      Object.entries(result.location).map(([key, point]) => [key, mapPoint(point)])
    )
  };
}

function isUsefulResult(result) {
  return Boolean(result?.data && result.data.length);
}

function positionsForSide(length, side, step) {
  if (side >= length) return [0];
  const positions = [0, Math.round((length - side) / 2), length - side];
  for (let position = step; position < length - side; position += step) {
    positions.push(position);
  }
  return [...new Set(positions)].sort((a, b) => a - b);
}
