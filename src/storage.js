import { deserializeProject, serializeProject } from "./project-codec.js";

const key = "qrxel:last-project-v1";

export function saveLastProject(project) {
  localStorage.setItem(key, JSON.stringify(serializeProject({ ...project, savedAt: new Date().toISOString() })));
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
