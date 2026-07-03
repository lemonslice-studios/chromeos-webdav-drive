# Privacy Policy

**Last Updated:** July 3, 2026

Your privacy and the security of your data are paramount. Because this extension accesses and manages files on your remote WebDAV server, we want to be completely transparent about how your data is handled.

---

## 1. No External Data Transmission (No Telemetry)
*   **Direct Connections Only:** The extension establishes direct, encrypted network connections from your ChromeOS device to the WebDAV endpoint you configure. 
*   **No Third-Party Servers:** There are no intermediary servers, proxy servers, telemetry pipelines, or analytic tracking systems. We do not collect, monitor, or transmit any logs, usage metrics, or file content to ourselves or any third party.

## 2. Secure Local Storage
*   **Credentials Storage:** Your WebDAV connection URL, username, and password or access token are stored locally on your ChromeOS device using Chrome's secure, extension-isolated `chrome.storage.local` API. 
*   **ChromeOS Partition Encryption:** ChromeOS automatically encrypts your entire user profile partition (including `chrome.storage.local`) on disk. When your device is locked or logged out, your configuration settings are fully encrypted.
*   **Sandboxing:** Chrome's extension security model ensures that other extensions, apps, or websites cannot read or write to this extension's local storage.

## 3. Temporary File Caching and Cleanup
*   **Write Buffers:** To support robust native file writing, editing, and appending within the ChromeOS Files App under Manifest V3 service worker lifecycle constraints, the extension temporarily caches active write buffers in `chrome.storage.local`.
*   **Automatic Eviction on Eject (Unmount):** The moment you eject/unmount your WebDAV drive from the ChromeOS Files App sidebar, the extension automatically deletes all temporary write buffers and file handles associated with that drive from local storage.
*   **Startup Verification:** During service worker initialization, the extension verifies all stored file handles against the list of currently mounted drives. Any orphaned or stale handles from aborted sessions are immediately and permanently removed.

## 4. HTTPS Enforcement
*   To prevent credential interception and eavesdropping over unencrypted networks, this extension strictly requires WebDAV URLs to begin with `https://`. Secure transport (TLS) is verified at both the interface level and inside the background worker.

## 5. Fully Open Source
*   To verify these claims and inspect the exact data flows yourself, this extension is completely open-source. You can review the full code repository on GitHub.
