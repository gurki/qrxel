import { deserializeProject, serializeProject } from "./project-codec.js";

const key = "qrxel:last-project-v1";
const sourceThumbnailKey = "qrxel:embed-source-thumbnail-v1";

export function saveLastProject(project, options = {}) {
  localStorage.setItem(key, JSON.stringify(serializeProject({ ...project, savedAt: new Date().toISOString() }, options)));
}

export function loadLastProject() {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  try {
    return deserializeProject(JSON.parse(raw));
  } catch {
    localStorage.removeItem(key);
    return null;
  }
}

export function loadEmbedSourceThumbnailSetting() {
  return localStorage.getItem(sourceThumbnailKey) !== "false";
}

export function saveEmbedSourceThumbnailSetting(enabled) {
  localStorage.setItem(sourceThumbnailKey, enabled ? "true" : "false");
}

export function removeSavedProjectThumbnail() {
  const project = loadLastProject();
  if (!project) return;
  project.sourceThumbnail = null;
  saveLastProject(project, { includeSourceThumbnail: false });
}
