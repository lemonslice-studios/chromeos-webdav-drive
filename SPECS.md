# Spec File: ChromeOS WebDAV File System Provider (FSP)
## Target Environment: ChromeOS / ChromiumOS (Manifest V3 Extension Architecture)
## Target Agent: Google Antigravity CLI Code Generation Agent

This specification guides the incremental, step-by-step implementation of a native WebDAV File Service for ChromeOS. The integration utilizes the **ChromeOS File System Provider (FSP) API** to mount remote WebDAV shares directly into the native ChromeOS Files app navigation sidebar.

---

## Technical Architecture & Constraints Matrix

Use `bun` as the way to manage and build the JavaScript project if needed.

### 1. Manifest V3 Constraints
* **Service Worker Context:** No DOM access, no `DOMParser`, no `window` object. 
* **Lifecycle:** Service Workers are ephemeral and can terminate after 30 seconds of inactivity. Long transfers must systematically extend the worker lifecycle or manage state across restarts.
* **Network Execution:** All network operations must use standard asynchronously driven `fetch()` calls.

### 2. Error Translation Matrix
ChromeOS FSP expects strict string-based error responses (`chrome.fileSystemProvider.ProviderError`). All catch blocks must map HTTP/WebDAV faults exactly to these tokens:
* `404 Not Found` $\rightarrow$ `"NOT_FOUND"`
* `401 Unauthorized` / `403 Forbidden` $\rightarrow$ `"ACCESS_DENIED"`
* `409 Conflict` $\rightarrow$ `"EXISTS"` (on creation) or `"IN_USE"`
* Network Timeout / Drop $\rightarrow$ `"IO"`

---

## Phase 1: Core Foundation & Sidebar Mounting

### Objective
Establish the minimal Extension structure, satisfy Manifest V3 constraints, register background lifecycles, and successfully execute a mount request that forces a new network volume to appear in the ChromeOS Files App.

### File Manifest Tree

```

├── manifest.json
├── service_worker.js
├── ui/
│   ├── popup.html
│   └── popup.js

```

### Technical Specs

#### `manifest.json`
Must explicitly declare `fileSystemProvider` and specify capabilities.
```json
{
  "manifest_version": 3,
  "name": "QuietTech WebDAV Drive",
  "version": "0.1.0",
  "permissions": ["fileSystemProvider", "storage"],
  "host_permissions": ["<all_urls>"],
  "background": {
    "service_worker": "service_worker.js",
    "type": "module"
  },
  "file_system_provider_capabilities": {
    "configurable": true,
    "watchable": false,
    "multiple_mounts": true,
    "source": "network"
  },
  "action": {
    "default_popup": "ui/popup.html"
  }
}

```

#### `ui/popup.html`

A lightweight, clean HTML form with three inputs:

1. WebDAV Endpoint URL (e.g., `https://example.com/dav/`)
2. Username
3. Password / App Token
4. A "Mount Drive" submission button.

#### `ui/popup.js`

Interceptors for form submissions. It validates that the URL begins with `https://`, saves connection strings to `chrome.storage.local`, and issues the initial programmatic system mount:

```javascript
chrome.fileSystemProvider.mount({
  fileSystemId: "webdav_primary_share",
  displayName: "WebDAV Remote",
  writable: true,
  supportsNotifyTag: false
}, () => {
  if (chrome.runtime.lastError) {
    console.error("Mount Failed:", chrome.runtime.lastError.message);
  } else {
    window.close();
  }
});

```

### Human Chromebook Verification Steps

1. Open your Chromebook's Chrome browser and navigate to `chrome://extensions/`.
2. Enable the **Developer mode** toggle switch in the top-right corner.
3. Click **Load unpacked** in the top-left and select the project root folder containing `manifest.json`.
4. Click the Extension puzzle-piece icon in your toolbar, select **QuietTech WebDAV Drive**.
5. Fill in dummy connection fields and click **Mount Drive**.
6. Open the native ChromeOS Files app using the shortcut `Ctrl + Alt + M`.
7. **Success Criteria:** Verify that a new network share titled `"WebDAV Remote"` appears cleanly in the left-hand navigation sidebar under the local downloads folder. Clicking it will spin infinitely or error out (as events are not yet wired up).

---

## Phase 2: Directory Resolution & Metadata Parsing

### Objective

Allow the user to click into the mounted volume, view the root directory structure, and drill down through subdirectories without crashing or stalling.

### Architecture Guardrails

Because standard WebDAV returns XML (`dav:multistatus`) payloads and Service Workers lack `DOMParser`, you must implement or bundle a lightweight, synchronous, string-based regex or iterative pure-JS XML tokenizer directly inside `service_worker.js`. Do not pull external minified CDN assets that rely on DOM elements.

### Technical Specs

#### `service_worker.js` (Event Wiring)

Implement listeners for directory parsing and metadata inspection:

```javascript
// Metadata Interception
chrome.fileSystemProvider.onGetMetadataRequested.addListener(async (options, onSuccess, onError) => {
  console.log("Metadata requested for path:", options.entryPath);
  try {
    // If root path "/" is requested, return root directory structure instantly
    if (options.entryPath === "/") {
      onSuccess({
        isDirectory: true,
        name: "/",
        size: 0,
        modificationTime: new Date()
      });
      return;
    }
    
    const meta = await executeWebDAVPropfind(options.fileSystemId, options.entryPath, 0);
    onSuccess(meta);
  } catch (err) {
    onError("NOT_FOUND");
  }
});

// Directory Content Interception
chrome.fileSystemProvider.onReadDirectoryRequested.addListener(async (options, onSuccess, onError) => {
  console.log("Directory read requested for:", options.directoryPath);
  try {
    const list = await executeWebDAVPropfind(options.fileSystemId, options.directoryPath, 1);
    // Remove the parent directory itself from the listing array
    const filteredList = list.filter(item => item.name !== options.directoryPath);
    onSuccess(filteredList, false); // false signifies pagination complete
  } catch (err) {
    onError("NOT_FOUND");
  }
});

```

#### WebDAV Parsing Engine Logic

1. Target an HTTP `PROPFIND` request toward the designated directory endpoint.
2. Inject a standard header: `Depth: 0` (for individual file/folder metadata) or `Depth: 1` (for children queries).
3. Inject header: `Content-Type: application/xml; charset="utf-8"`.
4. Parse the `<d:response>` elements, locating child tags `<d:href>`, `<d:getcontentlength>`, `<d:getlastmodified>`, and `<d:resourcetype><d:collection/></d:resourcetype>`.

### Chromebook Verification Steps

1. In `chrome://extensions/`, click the refresh icon on your unpacked extension to load the new service worker configuration.
2. Click the **service worker** diagnostic link on the extension card to spin up an isolated Chrome DevTools Inspector window targeting your background process.
3. Open the ChromeOS Files App and click on the `"WebDAV Remote"` drive mount.
4. **Success Criteria:** Observe incoming system logs inside your DevTools window showing `onGetMetadataRequested` and `onReadDirectoryRequested` events firing in real time. Mock out or hook live credentials up to a WebDAV host to ensure folder arrays successfully convert into directories inside the user UI.

---

## Phase 3: Optimistic File Reading & Chunk Streaming

### Objective

Enable non-blocking, memory-efficient previews and direct opens of files (text files, images, PDFs) without triggering Out-Of-Memory (OOM) failures or pulling massive whole-file targets down over the network pipeline prematurely.

### Technical Specs

ChromeOS breaks down physical reads via explicit chunk bounds inside `onReadFileRequested`, detailing an `offset` byte marker and an expected window `length`. Your service worker must pass these spatial variables directly down to the WebDAV host using native HTTP **Range Headers**.

#### `service_worker.js` (Streaming Handlers)

```javascript
// Active handle registry to persist file descriptors
const openFileHandles = new Map();

chrome.fileSystemProvider.onOpenFileRequested.addListener((options, onSuccess, onError) => {
  const handleId = Math.floor(Math.random() * 1000000);
  openFileHandles.set(handleId, { filePath: options.filePath });
  onSuccess(handleId);
});

chrome.fileSystemProvider.onReadFileRequested.addListener(async (options, onSuccess, onError) => {
  const handle = openFileHandles.get(options.openRequestId);
  if (!handle) {
    onError("INVALID_OPERATION");
    return;
  }

  try {
    const targetUrl = await getTargetUrl(options.fileSystemId, handle.filePath);
    const credentials = await getAuth(options.fileSystemId);
    
    const rangeHeader = `bytes=${options.offset}-${options.offset + options.length - 1}`;
    
    const response = await fetch(targetUrl, {
      method: "GET",
      headers: {
        "Authorization": credentials,
        "Range": rangeHeader
      }
    });

    if (response.status === 200 || response.status === 206) {
      const buffer = await response.arrayBuffer();
      onSuccess(buffer, false); // false maps to 'no additional chunking segments remaining for this explicit query'
    } else {
      onError("IO");
    }
  } catch (err) {
    onError("IO");
  }
});

chrome.fileSystemProvider.onCloseFileRequested.addListener((options, onSuccess, onError) => {
  openFileHandles.delete(options.openRequestId);
  onSuccess();
});

```

### Chromebook Verification Steps

1. Reload your extension inside `chrome://extensions/`.
2. Seed your remote WebDAV share with a text document (`test.txt`) and a small thumbnail image (`photo.jpg`).
3. Launch the ChromeOS Files app and select your remote mount point.
4. Double-click the `test.txt` asset.
5. **Success Criteria:** The internal ChromeOS Text Editor or QuickView environment must slide open smoothly, populating contents from your WebDAV host instantly. Inspect the Service Worker DevTools Network pane to explicitly verify that the corresponding outbound HTTP transaction contains a `Range: bytes=0-...` header.

---

## Phase 4: Writable Pipeline, File Creation & State Persistence

### Objective

Enable full read-write modification capabilities: creating empty files, nesting directories, deleting objects, and modifying existing files safely.

### Architecture Guardrails (Service Worker Timeout Management)

During an extended write operation, the Service Worker could potentially time out mid-stream. To protect active transfers:

* Implement an active connection counter.
* Call `chrome.storage.local` updates intermittently to register dirty state blocks, or dynamically orchestrate an asynchronous offscreen tracking document block during active writes if dealing with networks prone to high latency.

### Technical Specs

#### `service_worker.js` (Write Lifecycle Handling)

```javascript
chrome.fileSystemProvider.onCreateFileRequested.addListener(async (options, onSuccess, onError) => {
  try {
    await executeWebDAVWrite(options.fileSystemId, options.filePath, new ArrayBuffer(0));
    onSuccess();
  } catch (err) {
    onError("FAILED");
  }
});

chrome.fileSystemProvider.onWriteFileRequested.addListener(async (options, onSuccess, onError) => {
  const handle = openFileHandles.get(options.openRequestId);
  try {
    // Implement standard WebDAV PUT operations
    // Note: If server does not support partial PUT ranges, manage a temporary local chunk cache array buffer in storage
    await executeWebDAVChunkedPut(options.fileSystemId, handle.filePath, options.data, options.offset);
    onSuccess();
  } catch (err) {
    onError("IO");
  }
});

chrome.fileSystemProvider.onDeleteEntryRequested.addListener(async (options, onSuccess, onError) => {
  try {
    await executeWebDAVHttpCall(options.fileSystemId, options.entryPath, "DELETE");
    onSuccess();
  } catch (err) {
    onError("NOT_FOUND");
  }
});

```

### Chromebook Verification Steps

1. Refresh the extension backend inside your developer center console interface.
2. Access the Files App workspace view targeting the WebDAV network directory asset tree.
3. Right-click inside an empty folder region, select **New folder**, naming it `Production`.
4. Drag and drop a small image asset from your local Downloads directory into the remote filesystem folder view layout.
5. **Success Criteria:** The progress circle widget in the bottom shelf corner must accurately tick forward and indicate complete sync status. Log into an independent WebDAV browser panel interface or system terminal session to cross-verify that the newly moved assets physically reside on your server container setup.

---

## Phase 5: Production Hardening & Network Resiliency

### Objective

Wrap the entire platform logic into a strict security layer ensuring credentials are safe and connectivity dropouts do not crash the Operating System's file subsystem wrapper loops.

### Technical Specs

* **Secure Storage Strategy:** Ensure authentication keys are held cleanly inside localized encrypted sandbox maps through calling `chrome.storage.local.set()`. Never output raw unmasked access headers or passkeys to target log files.
* **Network Isolation Framework:** Before processing any FSP call layout array stack mapping, execute a simple parameter check utilizing standard `navigator.onLine`. If structural flags return false, abort processing explicitly and instantly echo back an `"OFFLINE"` provider token fault array structure to protect background system queue pools.

### Clean Implementation Validation Rules for Agent

* Always encapsulate structural response states using proper asynchronous `try/catch` syntax blocks.
* Do not attempt compilation using structural class configurations that lean heavily on DOM objects.
* Keep standard system operational event configurations split cleanly across separate single-responsibility method implementations.


