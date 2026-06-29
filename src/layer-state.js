export const TARGET_ORIGINAL = 1;
export const TARGET_INVERTED = 2;
export const VISIBILITY_NONE = 0;
export const VISIBILITY_ORIGINAL = TARGET_ORIGINAL;
export const VISIBILITY_INVERTED = TARGET_INVERTED;
export const VISIBILITY_BOTH = TARGET_ORIGINAL | TARGET_INVERTED;

export function normalizeTarget(value) {
  return Number(value) === TARGET_INVERTED ? TARGET_INVERTED : TARGET_ORIGINAL;
}

export function normalizeVisibility(value) {
  const mask = Number(value);
  return Number.isInteger(mask) && mask >= VISIBILITY_NONE && mask <= VISIBILITY_BOTH ? mask : VISIBILITY_BOTH;
}

export function targetName(target) {
  return normalizeTarget(target) === TARGET_INVERTED ? "inverted" : "original";
}

export function visibilityAllows(visibility, target) {
  return Boolean(normalizeVisibility(visibility) & normalizeTarget(target));
}

export function visibilityMode(visibility) {
  const mask = normalizeVisibility(visibility);
  if (mask === VISIBILITY_BOTH) return "both";
  if (mask === VISIBILITY_ORIGINAL) return "original";
  if (mask === VISIBILITY_INVERTED) return "inverted";
  return "none";
}

export function nextVisibility(visibility) {
  const mask = normalizeVisibility(visibility);
  if (mask === VISIBILITY_BOTH) return VISIBILITY_ORIGINAL;
  if (mask === VISIBILITY_ORIGINAL) return VISIBILITY_INVERTED;
  if (mask === VISIBILITY_INVERTED) return VISIBILITY_NONE;
  return VISIBILITY_BOTH;
}
