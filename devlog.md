# Devlog

## 2026-06-29

- Built the qrxel Vite PWA foundation with Bun scripts, a dark 8-bit mobile-first UI, installable app metadata, offline service worker files, and static-host-friendly relative paths.
- Added QR import from a single take-photo/upload control, HEIC conversion support, jsQR detection, multi-pass scanning, perspective sampling, finder/timing scoring, and automatic inverted-code detection.
- Implemented the editor canvas with exact QR module rendering, cream paper background, black preview mode when the base layer is hidden, tap/drag painting, undo, reset, invert, zoom, pan, and safeguards against accidental painting while moving the canvas.
- Reworked the project model around an immutable QR matrix, a single base layer, overlapping color layers, per-layer visibility, per-layer black/white target modes, persistent inversion behavior, and compact base64 bitmap encoding for saved project JSON.
- Added import/export workflows for SVG, high-resolution PNG, social PNG, compact project JSON, recognizable filenames, source thumbnails, and project round trips.
- Refined the palette and controls through several mobile layout passes, keeping color buttons compact, layer controls visible, and the UI readable on both dark and cream QR backgrounds.
- Added marker annotations parented to color layers, marker visibility toggles, layer-aware marker colors, crisp marker export rendering, and marker labels in Bluesky alt text.
- Integrated direct Bluesky posting with a settings menu, app-password session handling, post preview, hashtag facets, qrxel-first image order, original-input attachment, and generated alt text that omits decoded QR content by default.
- Added automated coverage for extraction, inversion, bitmap packing, export behavior, markers, filenames, Bluesky helper output, and Bluesky post image ordering.
- Added README documentation with an example screenshot and this append-only devlog.
- Made export and Bluesky posting visibility-aware, including original, inverted, layers-only, and source image variants that respect current layer states and omit empty artwork images.
- Added a source-thumbnail privacy setting that can prevent thumbnails from being captured, saved locally, or embedded in project JSON exports.
- Fixed Bluesky post preview rendering so omitted image variants disappear completely instead of showing blank placeholder slots.
- Changed PNG export back to a single current-view image while keeping the multi-image variant flow dedicated to Bluesky posting.
- Upgraded project JSON to a clean v6 schema with ULIDs for projects and markers, compact numeric layer visibility masks, numeric layer/marker targets, and a user-editable project name.
