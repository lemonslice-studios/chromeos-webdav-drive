# ChromeOS WebDAV Drive

A native WebDAV File System Provider (FSP) extension for ChromeOS built with Manifest V3. This extension mounts remote WebDAV shares (such as Nextcloud, Apache, or ownCloud) directly into the navigation sidebar of the native ChromeOS Files App.

---

## Core Features

*   **⚡ Seamless ChromeOS Integration**: Adds a native network storage drive directly into the left-hand navigation sidebar of the ChromeOS Files app (alongside Google Drive and local storage) using a Material 3-styled configuration panel with strict HTTPS validation.
*   **📂 Zero-Dependency Directory Traversal**: Navigates complex, deeply nested remote multi-status directory structures and metadata smoothly without requiring local DOM dependencies or heavy system overhead.
*   **🚀 High-Performance Optimistic File Streaming**: Streams media, documents, and large files instantly and memory-efficiently using modern chunked-transfer protocols, with an intelligent local slicing fallback to ensure compatibility with standard legacy servers.
*   **✏️ Full Read-Write Filesystem Capabilities**: Supports complete cloud file lifecycle management, including creating folders, rewriting or editing files, renaming, moving, copying, and deleting remote assets natively.
*   **💾 Crash-Resilient Session Recovery**: Safeguards active transfers against unexpected background state changes or worker wakeups by automatically caching active file handles and unwritten buffers safely in local storage.
*   **🛡️ Network-Aware Resiliency & Privacy**: Actively monitors connection drops to safely isolate system queue operations during offline states, paired with clean, security-hardened logging that keeps authorization keys hidden from traces.

---

## Getting Started (Developer Setup)

1.  Open Chrome on your Chromebook and navigate to `chrome://extensions/`.
2.  Enable **Developer mode** in the top-right corner.
3.  Click **Load unpacked** in the top-left and select this repository root folder containing `manifest.json`.
4.  Open the Extension tray, click **WebDAV Drive**, and enter your WebDAV endpoint and credentials.
5.  Launch the Files app (`Ctrl + Alt + M`) to access your mounted drive.
