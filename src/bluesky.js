import { TARGET_INVERTED, TARGET_ORIGINAL, visibilityAllows } from "./layer-state.js";

const service = "https://bsky.social";
const sessionKey = "qrxel:bluesky-session-v1";

export function loadBlueskySession() {
  const raw = localStorage.getItem(sessionKey);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    localStorage.removeItem(sessionKey);
    return null;
  }
}

export function saveBlueskySession(session) {
  localStorage.setItem(sessionKey, JSON.stringify(session));
}

export function clearBlueskySession() {
  localStorage.removeItem(sessionKey);
}

export async function loginBluesky(identifier, password) {
  const session = await xrpc("com.atproto.server.createSession", {
    method: "POST",
    body: JSON.stringify({ identifier, password })
  });
  saveBlueskySession(session);
  return session;
}

export async function postQrxelToBluesky({ session, caption, images, project }) {
  const liveSession = await refreshBlueskySession(session);
  const uploadedImages = [];
  for (const image of images) {
    const uploaded = await uploadBlob(liveSession, image.blob);
    uploadedImages.push({
      image: uploaded.blob,
      alt: image.alt || imageAltText(image.key, project)
    });
  }
  const text = caption?.trim() || shareCaption();
  const record = {
    $type: "app.bsky.feed.post",
    text,
    facets: tagFacets(text),
    createdAt: new Date().toISOString(),
    embed: {
      $type: "app.bsky.embed.images",
      images: uploadedImages
    }
  };

  const result = await authedXrpc(liveSession, "com.atproto.repo.createRecord", {
    method: "POST",
    body: JSON.stringify({
      repo: liveSession.did,
      collection: "app.bsky.feed.post",
      record
    })
  });
  saveBlueskySession(liveSession);
  return { result, session: liveSession };
}

export function shareCaption() {
  return "I made a #qrxel";
}

export function inputAltText() {
  return "A crisp black-and-white QR code used as the source for a qrxel artwork.";
}

export function artworkAltText(project) {
  return artworkAltTextWithPrefix(project, "A colorful pixel-art QR code artwork made with qrxel.");
}

export function originalAltText(project) {
  return artworkAltTextWithPrefix(project, "A qrxel artwork showing edits made on pixels matching the original scan polarity over the QR matrix.", TARGET_ORIGINAL);
}

export function invertedAltText(project) {
  return artworkAltTextWithPrefix(project, "An inverted qrxel companion image showing edits made on pixels that were black in the source QR code over the inverted QR matrix.", TARGET_INVERTED);
}

export function layersAltText(project) {
  return artworkAltTextWithPrefix(project, "A qrxel artwork on a black background showing all painted color layers without the QR matrix.");
}

function artworkAltTextWithPrefix(project, prefix, target = null) {
  const labels = visibleMarkerLabels(project, target);
  if (!labels.length) return prefix;
  return `${prefix} Markers label shapes as: ${labels.join(", ")}.`;
}

function imageAltText(key, project) {
  if (key === "source") return inputAltText();
  if (key === "inverted") return invertedAltText(project);
  if (key === "layers") return layersAltText(project);
  return originalAltText(project);
}

export function tagFacets(text) {
  const encoder = new TextEncoder();
  const facets = [];
  for (const match of text.matchAll(/(^|\s)#([a-zA-Z0-9_]+)/g)) {
    const tagStart = match.index + match[1].length;
    const tagEnd = tagStart + match[2].length + 1;
    facets.push({
      index: {
        byteStart: encoder.encode(text.slice(0, tagStart)).length,
        byteEnd: encoder.encode(text.slice(0, tagEnd)).length
      },
      features: [
        {
          $type: "app.bsky.richtext.facet#tag",
          tag: match[2]
        }
      ]
    });
  }
  return facets;
}

async function refreshBlueskySession(session) {
  if (!session?.refreshJwt) throw new Error("Connect Bluesky first.");
  const refreshed = await xrpc("com.atproto.server.refreshSession", {
    method: "POST",
    headers: { Authorization: `Bearer ${session.refreshJwt}` }
  });
  return refreshed;
}

async function uploadBlob(session, blob) {
  return authedXrpc(session, "com.atproto.repo.uploadBlob", {
    method: "POST",
    headers: { "Content-Type": blob.type || "image/png" },
    body: blob
  });
}

async function authedXrpc(session, method, options = {}) {
  if (!session?.accessJwt) throw new Error("Connect Bluesky first.");
  return xrpc(method, {
    ...options,
    headers: {
      ...options.headers,
      Authorization: `Bearer ${session.accessJwt}`
    }
  });
}

async function xrpc(method, options = {}) {
  const response = await fetch(`${service}/xrpc/${method}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...options.headers
    }
  });
  if (!response.ok) {
    const message = await errorMessage(response);
    throw new Error(message || `Bluesky request failed (${response.status}).`);
  }
  return response.json();
}

async function errorMessage(response) {
  try {
    const data = await response.json();
    return data.message || data.error || "";
  } catch {
    return "";
  }
}

function visibleMarkerLabels(project, target = null) {
  if (project?.markersVisible === false) return [];
  const visibleLayers = project?.visibleLayers || {};
  return (project?.markers || [])
    .filter((marker) => marker?.label && (!target || marker.target === target) && layerVisible(visibleLayers[marker.color], marker.target || TARGET_ORIGINAL))
    .map((marker) => marker.label.trim())
    .filter(Boolean)
    .slice(0, 8);
}

function layerVisible(value, target) {
  return visibilityAllows(value, target);
}
