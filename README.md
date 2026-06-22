# QuietTech WebDAV Drive

A native WebDAV File System Provider (FSP) extension for ChromeOS built with Manifest V3. This extension mounts remote WebDAV shares (such as Nextcloud, Apache, or ownCloud) directly into the navigation sidebar of the native ChromeOS Files App.

---

## Features Implemented

*   **⚡ Native Sidebar Mounting (Phase 1)**: Glassmorphism-styled popup configuration panel utilizing Google's *Outfit* typography to mount remote endpoints with secure HTTPS validation.
*   **📂 Traversal & Custom Parsing (Phase 2)**: A custom, lightweight, pure JavaScript XML parser built into the background service worker (avoiding DOM dependencies) to parse multi-status directory structures and metadata.
*   **🚀 Optimistic Chunk Streaming (Phase 3)**: High-performance, memory-efficient file viewing using HTTP `Range` headers to stream chunks on demand, with a local slicing fallback for standard server compatibility.
*   **✏️ Writable Pipeline & Recovery (Phase 4)**: Support for file edits, folder creation (`MKCOL`), renames/moves (`MOVE`), copies (`COPY`), and deletions. Persistent write caching in `chrome.storage.local` recovers active file descriptors and dirty buffers after background worker wakeups.
*   **🛡️ Production Hardening (Phase 5)**: Automated connection monitoring via `navigator.onLine` returning `"IO"` signals instantly on dropout, and clean developer logging that silences expected file-checking trace noise.

---

## Getting Started (Developer Setup)

1.  Open Chrome on your Chromebook and navigate to `chrome://extensions/`.
2.  Enable **Developer mode** in the top-right corner.
3.  Click **Load unpacked** in the top-left and select this repository root folder containing `manifest.json`.
4.  Open the Extension tray, click **QuietTech WebDAV Drive**, and enter your WebDAV endpoint and credentials.
5.  Launch the Files app (`Ctrl + Alt + M`) to access your mounted drive.
