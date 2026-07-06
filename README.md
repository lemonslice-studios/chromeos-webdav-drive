# ChromeOS WebDAV Drive

A native WebDAV File System Provider (FSP) extension for ChromeOS. This extension mounts remote WebDAV shares (such as Nextcloud, UGREEN NAS, or SFtpGo) directly into the navigation sidebar of the native ChromeOS Files App.

<a href="https://chromewebstore.google.com/detail/cglpnokgfkmigdbjgkpghnfnanhondhe?utm_source=item-share-cb">
  <picture>
    <source srcset="https://chromeos.dev/badges/en/dark.svg" media="(prefers-color-scheme: dark)">
    <img src="https://chromeos.dev/badges/en/secondary.svg" alt="Add to Chromebook"/>
  </picture>
</a>

---

## Core Features

*   **⚡ Seamless ChromeOS Integration**: Adds a native network storage drive directly into the left-hand navigation sidebar of the ChromeOS Files app (alongside Google Drive and local storage) using a Material 3-styled configuration panel with strict HTTPS validation.
*   **📂 Zero-Dependency Directory Traversal**: Navigates complex, deeply nested remote multi-status directory structures and metadata smoothly without requiring local DOM dependencies or heavy system overhead.
*   **🚀 High-Performance Optimistic File Streaming**: Streams media, documents, and large files instantly and memory-efficiently using modern chunked-transfer protocols, with an intelligent local slicing fallback to ensure compatibility with standard legacy servers.
*   **✏️ Full Read-Write Filesystem Capabilities**: Supports complete cloud file lifecycle management, including creating folders, rewriting or editing files, renaming, moving, copying, and deleting remote assets natively.
*   **💾 Crash-Resilient Session Recovery**: Safeguards active transfers against unexpected background state changes or worker wakeups by automatically caching active file handles and unwritten buffers safely in local storage.
*   **🛡️ Network-Aware Resiliency & Privacy**: Actively monitors connection drops to safely isolate system queue operations during offline states, paired with clean, security-hardened logging that keeps authorization keys hidden from traces.

---

## Security, Trust & Open Source

Accessing personal and enterprise storage solutions demands absolute trust. To give you full peace of mind when connecting to your WebDAV services:
*   **Direct Architecture**: The extension establishes direct socket connections to your WebDAV server. No analytics, tracking codes, external API keys, or intermediate cloud servers are used.
*   **Local Sandboxed Storage**: Connection parameters and credentials are kept strictly inside the extension's local sandboxed state (`chrome.storage.local`), which ChromeOS automatically encrypts on disk when your profile is locked.
*   **Immediate Cache Eviction**: Dynamic local write buffers are automatically destroyed the moment you unmount or eject a drive, keeping your local disk clean.
*   **Inspectable Codebase**: The entire codebase is open source and peer-reviewable so you can verify how your authentication tokens and files are handled.

For complete details on data handling, refer to our [Privacy Policy](PRIVACY.md).

---

## Getting Started (Developer Setup)

1.  Open Chrome on your Chromebook and navigate to `chrome://extensions/`.
2.  Enable **Developer mode** in the top-right corner.
3.  Click **Load unpacked** in the top-left and select this repository root folder containing `manifest.json`.
4.  Open the Extension tray, click **WebDAV Drive**, and enter your WebDAV endpoint and credentials.
5.  Launch the Files app (`Ctrl + Alt + M`) to access your mounted drive.

---

## License

This project is licensed under the [MIT License](LICENSE).

