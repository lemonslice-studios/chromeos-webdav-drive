// service_worker.js - WebDAV Drive Service Worker

console.log("WebDAV Drive service worker initialized.");

// Active handle registry to persist file descriptors in memory
const openFileHandles = new Map();

// Track pending FSP mount/configure requests and windows
let pendingMountRequest = null;
const pendingConfigureRequests = new Map();

let activeWindowId = null;
let activeWindowType = null; // "mount" or "configure"
let activeConfigureRequestId = null;

// -------------------------------------------------------------
// Storage Persistence Helpers for Service Worker Lifecycles
// -------------------------------------------------------------

// Convert Uint8Array to base64 string
function uint8ArrayToBase64(uint8Array) {
  let binary = "";
  const len = uint8Array.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(uint8Array[i]);
  }
  return btoa(binary);
}

// Convert base64 string to Uint8Array
function base64ToUint8Array(base64) {
  if (!base64) return new Uint8Array(0);
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// Save an active file handle and its buffer state to chrome.storage.local
async function saveHandleToStorage(handleId, handle) {
  const key = `handle_${handleId}`;
  try {
    const base64Buffer = uint8ArrayToBase64(handle.buffer);
    await chrome.storage.local.set({
      [key]: {
        fileSystemId: handle.fileSystemId,
        filePath: handle.filePath,
        mode: handle.mode,
        buffer: base64Buffer, // Store base64 string
        isDirty: handle.isDirty
      }
    });
  } catch (err) {
    console.error("Failed to save handle state to storage:", err);
  }
}

// Remove handle state from storage upon closure
async function removeHandleFromStorage(handleId) {
  const key = `handle_${handleId}`;
  try {
    await chrome.storage.local.remove(key);
  } catch (err) {
    console.error("Failed to remove handle state from storage:", err);
  }
}

// Restore handles from storage during service worker startup, cleaning up stale ones
async function restoreOpenFileHandles() {
  try {
    const activeMounts = await new Promise((resolve) => {
      chrome.fileSystemProvider.getAll((systems) => {
        resolve(new Set((systems || []).map(s => s.fileSystemId)));
      });
    });

    const allData = await chrome.storage.local.get(null);
    for (const [key, value] of Object.entries(allData)) {
      if (key.startsWith("handle_")) {
        const handleId = parseInt(key.substring(7), 10);

        // Clean up handle if the file system is no longer mounted
        if (!value.fileSystemId || !activeMounts.has(value.fileSystemId)) {
          console.log(`Cleaning up stale/orphaned file handle from storage: ${key}`);
          await chrome.storage.local.remove(key);
          continue;
        }

        const buffer = base64ToUint8Array(value.buffer);
        openFileHandles.set(handleId, {
          fileSystemId: value.fileSystemId,
          filePath: value.filePath,
          mode: value.mode,
          buffer: buffer,
          isDirty: value.isDirty
        });
      }
    }
    console.log(`Restored ${openFileHandles.size} file handle(s) from storage.`);
  } catch (err) {
    console.error("Failed to restore open file handles:", err);
  }
}

// Run state restoration instantly on service worker activation
restoreOpenFileHandles();

// -------------------------------------------------------------
// Helper Functions for Configuration and Authentication
// -------------------------------------------------------------

// Retrieve connection settings from chrome.storage.local
async function getConnection(fileSystemId) {
  const data = await chrome.storage.local.get(fileSystemId);
  const conn = data[fileSystemId];
  if (!conn) {
    throw new Error("NOT_FOUND");
  }
  // Defense-in-depth: Ensure URL is HTTPS and does not contain credentials
  if (!conn.url || !conn.url.toLowerCase().startsWith("https://")) {
    throw new Error("ACCESS_DENIED");
  }
  try {
    const urlObj = new URL(conn.url);
    if (urlObj.username || urlObj.password) {
      throw new Error("ACCESS_DENIED");
    }
  } catch (e) {
    throw new Error("ACCESS_DENIED");
  }
  return conn;
}

// Generate the Basic auth header (Unicode/UTF-8 safe)
function getAuthHeader(username, password) {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const creds = btoa(binary);
  return `Basic ${creds}`;
}

// Map JavaScript errors to Chrome FSP expected error strings
function mapErrorToProviderError(err) {
  const msg = err.message || "";
  if (msg === "NOT_FOUND") return "NOT_FOUND";
  if (msg === "ACCESS_DENIED") return "ACCESS_DENIED";
  if (msg === "OFFLINE") return "IO";
  if (msg === "IO") return "IO";
  return "FAILED";
}

// Check network status before starting operations
function checkOnline() {
  if (!navigator.onLine) {
    throw new Error("OFFLINE");
  }
}

// -------------------------------------------------------------
// Path Normalization Helpers
// -------------------------------------------------------------

// Build a clean, properly encoded request URL combining WebDAV endpoint and entry path
function buildRequestUrl(endpointUrl, entryPath) {
  let url = endpointUrl;
  if (!url.endsWith("/")) url += "/";

  // Encode each segment of the path
  const encodedParts = entryPath.split("/").map(part => encodeURIComponent(part));
  let path = encodedParts.filter((p, index) => p !== "" || index === 0).join("/");
  if (path.startsWith("/")) path = path.substring(1);

  // Keep trailing slash if it was present in entryPath and isn't root
  if (entryPath.endsWith("/") && !path.endsWith("/") && path !== "") {
    path += "/";
  }

  return url + path;
}

// Resolve the relative path in the mounted filesystem from href returned by server
function getRelativePath(href, endpointUrl) {
  let decodedHref = decodeURIComponent(href);

  // Extract path if absolute URL is returned
  if (decodedHref.startsWith("http://") || decodedHref.startsWith("https://")) {
    try {
      const hrefUrl = new URL(decodedHref);
      decodedHref = hrefUrl.pathname;
    } catch (e) { }
  }

  let prefix = "";
  try {
    const epUrl = new URL(endpointUrl);
    prefix = epUrl.pathname;
  } catch (e) {
    prefix = endpointUrl;
  }

  if (!prefix.endsWith("/")) prefix += "/";

  let relPath = decodedHref;
  if (relPath.startsWith(prefix)) {
    relPath = relPath.substring(prefix.length);
  } else if (relPath.startsWith(prefix.substring(0, prefix.length - 1))) {
    relPath = relPath.substring(prefix.length - 1);
  }

  if (!relPath.startsWith("/")) {
    relPath = "/" + relPath;
  }

  if (relPath.endsWith("/") && relPath.length > 1) {
    relPath = relPath.slice(0, -1);
  }

  return relPath;
}

// Get the base file/folder name from a relative path
function getBaseName(path) {
  if (path === "/") return "/";
  const parts = path.split("/");
  const filtered = parts.filter(p => p !== "");
  if (filtered.length === 0) return "/";
  return filtered[filtered.length - 1];
}

// -------------------------------------------------------------
// URL and Auth Resolvers for File Operations
// -------------------------------------------------------------

async function getTargetUrl(fileSystemId, filePath) {
  const conn = await getConnection(fileSystemId);
  return buildRequestUrl(conn.url, filePath);
}

async function getAuth(fileSystemId) {
  const conn = await getConnection(fileSystemId);
  return getAuthHeader(conn.username, conn.password);
}

// Find an active write handle matching a specific path
function getOpenFileHandleByPath(filePath) {
  for (const [handleId, handle] of openFileHandles.entries()) {
    if (handle.filePath === filePath && handle.mode === "WRITE") {
      return { handleId, handle };
    }
  }
  return null;
}

// -------------------------------------------------------------
// XML Parsing Engine (Pure JS Tokenizer)
// -------------------------------------------------------------

function parsePropfindResponse(xmlText, endpointUrl) {
  const list = [];
  // Match each <d:response> or <response> tag blocks
  const responseRegex = /<[^>:]*?:?response[^>]*>([\s\S]*?)<\/[^>:]*?:?response>/gi;
  let match;

  while ((match = responseRegex.exec(xmlText)) !== null) {
    const responseXml = match[1];

    // Extract <d:href> or <href> content
    const hrefMatch = /<[^>:]*?:?href[^>]*>([\s\S]*?)<\/[^>:]*?:?href>/i.exec(responseXml);
    if (!hrefMatch) continue;
    const href = hrefMatch[1].trim();

    const relPath = getRelativePath(href, endpointUrl);
    const name = getBaseName(relPath);

    // Check if it's a directory (<collection>) within <resourcetype>
    const resourceTypeMatch = /<[^>:]*?:?resourcetype[^>]*>([\s\S]*?)<\/[^>:]*?:?resourcetype>/i.exec(responseXml);
    const isDirectory = resourceTypeMatch ? /<[^>:]*?:?collection/i.test(resourceTypeMatch[1]) : false;

    // Extract file size <getcontentlength>
    const lengthMatch = /<[^>:]*?:?getcontentlength[^>]*>(\d+)<\/[^>:]*?:?getcontentlength>/i.exec(responseXml);
    const size = lengthMatch ? parseInt(lengthMatch[1], 10) : 0;

    // Extract modification date <getlastmodified>
    const modifiedMatch = /<[^>:]*?:?getlastmodified[^>]*>([\s\S]*?)<\/[^>:]*?:?getlastmodified>/i.exec(responseXml);
    let modificationTime = new Date();
    if (modifiedMatch) {
      try {
        const d = new Date(modifiedMatch[1].trim());
        if (!isNaN(d.getTime())) {
          modificationTime = d;
        }
      } catch (e) { }
    }

    list.push({
      name: name,
      isDirectory: isDirectory,
      size: size,
      modificationTime: modificationTime,
      relPath: relPath
    });
  }

  return list;
}

// -------------------------------------------------------------
// WebDAV Request Wrappers
// -------------------------------------------------------------

async function executeWebDAVPropfind(fileSystemId, entryPath, depth) {
  const conn = await getConnection(fileSystemId);
  const url = buildRequestUrl(conn.url, entryPath);
  const authHeader = getAuthHeader(conn.username, conn.password);

  const body = `<?xml version="1.0" encoding="utf-8" ?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:resourcetype/>
    <d:getcontentlength/>
    <d:getlastmodified/>
  </d:prop>
</d:propfind>`;

  const response = await fetch(url, {
    method: "PROPFIND",
    headers: {
      "Authorization": authHeader,
      "Depth": depth.toString(),
      "Content-Type": 'application/xml; charset="utf-8"'
    },
    body: body,
    credentials: "omit"
  });

  if (!response.ok) {
    if (response.status === 404) {
      throw new Error("NOT_FOUND");
    } else if (response.status === 401 || response.status === 403) {
      throw new Error("ACCESS_DENIED");
    } else {
      throw new Error("IO");
    }
  }

  const xmlText = await response.text();
  const list = parsePropfindResponse(xmlText, conn.url);

  if (depth === 0) {
    if (list.length === 0) {
      throw new Error("NOT_FOUND");
    }
    return list[0];
  }
  return list;
}

// Execute basic WebDAV HTTP Call (e.g. DELETE, MKCOL, MOVE, COPY)
async function executeWebDAVHttpCall(fileSystemId, path, method, extraHeaders = {}) {
  const targetUrl = await getTargetUrl(fileSystemId, path);
  const credentials = await getAuth(fileSystemId);

  const headers = {
    "Authorization": credentials,
    ...extraHeaders
  };

  const response = await fetch(targetUrl, {
    method: method,
    headers: headers,
    credentials: "omit"
  });

  if (!response.ok) {
    if (response.status === 404) {
      throw new Error("NOT_FOUND");
    } else if (response.status === 401 || response.status === 403) {
      throw new Error("ACCESS_DENIED");
    } else {
      throw new Error("IO");
    }
  }
}

// Write file directly to the WebDAV host using PUT
async function executeWebDAVWrite(fileSystemId, filePath, bodyBuffer) {
  const targetUrl = await getTargetUrl(fileSystemId, filePath);
  const credentials = await getAuth(fileSystemId);

  const response = await fetch(targetUrl, {
    method: "PUT",
    headers: {
      "Authorization": credentials,
      "Content-Type": "application/octet-stream"
    },
    body: bodyBuffer,
    credentials: "omit"
  });

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error("ACCESS_DENIED");
    } else {
      throw new Error("IO");
    }
  }
}

// -------------------------------------------------------------
// Chrome File System Provider (FSP) Listeners
// -------------------------------------------------------------

// Metadata Interception
chrome.fileSystemProvider.onGetMetadataRequested.addListener(async (options, onSuccess, onError) => {
  console.log("Metadata requested for path:", options.entryPath);
  try {
    checkOnline();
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
    onSuccess({
      isDirectory: meta.isDirectory,
      name: meta.name,
      size: meta.size,
      modificationTime: meta.modificationTime
    });
  } catch (err) {
    // Silence expected NOT_FOUND warnings in developer console to keep logs clean
    if (err.message !== "NOT_FOUND") {
      console.error("onGetMetadataRequested error:", err);
    } else {
      console.log(`Metadata checked (not found) for non-existent path: ${options.entryPath}`);
    }
    onError(mapErrorToProviderError(err));
  }
});

// Directory Content Interception
chrome.fileSystemProvider.onReadDirectoryRequested.addListener(async (options, onSuccess, onError) => {
  console.log("Directory read requested for:", options.directoryPath);
  try {
    checkOnline();
    const list = await executeWebDAVPropfind(options.fileSystemId, options.directoryPath, 1);

    // Remove the parent directory itself from the listing array
    const parentPath = options.directoryPath;
    const filteredList = list
      .filter(item => {
        const normParent = parentPath.endsWith("/") && parentPath.length > 1 ? parentPath.slice(0, -1) : parentPath;
        const normItem = item.relPath.endsWith("/") && item.relPath.length > 1 ? item.relPath.slice(0, -1) : item.relPath;
        return normItem !== normParent;
      })
      .map(item => ({
        name: item.name,
        isDirectory: item.isDirectory,
        size: item.size,
        modificationTime: item.modificationTime
      }));

    onSuccess(filteredList, false);
  } catch (err) {
    console.error("onReadDirectoryRequested error:", err);
    onError(mapErrorToProviderError(err));
  }
});

// Open File Interception
chrome.fileSystemProvider.onOpenFileRequested.addListener(async (options, onSuccess, onError) => {
  console.log("OpenFile requested for path:", options.filePath, "mode:", options.mode);
  try {
    checkOnline();
    let buffer = new Uint8Array(0);

    // Pre-load content for WRITE mode so we support partial edits and appends
    if (options.mode === "WRITE") {
      try {
        const targetUrl = await getTargetUrl(options.fileSystemId, options.filePath);
        const credentials = await getAuth(options.fileSystemId);
        const response = await fetch(targetUrl, {
          method: "GET",
          headers: { "Authorization": credentials },
          credentials: "omit"
        });
        if (response.ok) {
          const ab = await response.arrayBuffer();
          buffer = new Uint8Array(ab);
        }
      } catch (e) {
        console.log("Pre-fetch failed or file is new, initializing empty buffer.", e);
      }
    }

    const handle = {
      fileSystemId: options.fileSystemId,
      filePath: options.filePath,
      mode: options.mode,
      buffer: buffer,
      isDirty: false
    };

    openFileHandles.set(options.requestId, handle);
    await saveHandleToStorage(options.requestId, handle);
    onSuccess();
  } catch (err) {
    console.error("OpenFile failed:", err);
    onError(mapErrorToProviderError(err));
  }
});

// Read File Interception
chrome.fileSystemProvider.onReadFileRequested.addListener(async (options, onSuccess, onError) => {
  console.log("ReadFile requested. Handle:", options.openRequestId, "offset:", options.offset, "length:", options.length);
  try {
    checkOnline();
    const handle = openFileHandles.get(options.openRequestId);
    if (!handle) {
      console.error("ReadFile failed: invalid operation, handle not found.");
      onError("INVALID_OPERATION");
      return;
    }

    const targetUrl = await getTargetUrl(options.fileSystemId, handle.filePath);
    const credentials = await getAuth(options.fileSystemId);
    const rangeHeader = `bytes=${options.offset}-${options.offset + options.length - 1}`;

    const response = await fetch(targetUrl, {
      method: "GET",
      headers: {
        "Authorization": credentials,
        "Range": rangeHeader
      },
      credentials: "omit"
    });

    if (response.status === 200 || response.status === 206) {
      let buffer = await response.arrayBuffer();
      if (response.status === 200) {
        buffer = buffer.slice(options.offset, options.offset + options.length);
      }
      onSuccess(buffer, false);
    } else if (response.status === 416) {
      // HTTP 416 (Range Not Satisfiable) indicates the offset is at or beyond EOF.
      // We return an empty buffer and succeed to notify the Files App of EOF.
      console.log("ReadFile HTTP 416 Range Not Satisfiable received, returning empty buffer (EOF).");
      onSuccess(new ArrayBuffer(0), false);
    } else {
      console.error("ReadFile HTTP Error status:", response.status);
      if (response.status === 404) {
        onError("NOT_FOUND");
      } else if (response.status === 401 || response.status === 403) {
        onError("ACCESS_DENIED");
      } else {
        onError("IO");
      }
    }
  } catch (err) {
    console.error("ReadFile network exception:", err);
    onError(mapErrorToProviderError(err));
  }
});

// Close File Interception (Flushes in-memory cache to WebDAV using PUT on close)
chrome.fileSystemProvider.onCloseFileRequested.addListener(async (options, onSuccess, onError) => {
  console.log("CloseFile requested for handle:", options.openRequestId);
  try {
    checkOnline();
    const handle = openFileHandles.get(options.openRequestId);
    if (!handle) {
      onError("INVALID_OPERATION");
      return;
    }

    if (handle.mode === "WRITE" && handle.isDirty) {
      console.log("Flushing dirty buffer to WebDAV server for path:", handle.filePath);
      await executeWebDAVWrite(options.fileSystemId, handle.filePath, handle.buffer);
    }

    openFileHandles.delete(options.openRequestId);
    await removeHandleFromStorage(options.openRequestId);
    onSuccess();
  } catch (err) {
    console.error("CloseFile write flush failed:", err);
    onError(mapErrorToProviderError(err));
  }
});

// Write File Interception (Caches writes in memory/storage dynamically)
chrome.fileSystemProvider.onWriteFileRequested.addListener(async (options, onSuccess, onError) => {
  console.log("WriteFile requested. Handle:", options.openRequestId, "offset:", options.offset, "length:", options.data.byteLength);
  try {
    checkOnline();
    const handle = openFileHandles.get(options.openRequestId);
    if (!handle) {
      console.error("WriteFile failed: handle not found.");
      onError("INVALID_OPERATION");
      return;
    }

    const chunk = new Uint8Array(options.data);
    const endPosition = options.offset + chunk.length;

    // Dynamically resize buffer to accommodate incoming offsets
    if (endPosition > handle.buffer.length) {
      const newBuffer = new Uint8Array(endPosition);
      newBuffer.set(handle.buffer);
      handle.buffer = newBuffer;
    }

    // Inject chunk at designated offset
    handle.buffer.set(chunk, options.offset);
    handle.isDirty = true;

    // Save state update to storage to survive SW restarts
    await saveHandleToStorage(options.openRequestId, handle);
    onSuccess();
  } catch (err) {
    console.error("WriteFile error:", err);
    onError(mapErrorToProviderError(err));
  }
});

// Truncate File Interception (Sets new size for cached buffer or server file)
chrome.fileSystemProvider.onTruncateRequested.addListener(async (options, onSuccess, onError) => {
  console.log("Truncate requested for path:", options.filePath, "length:", options.length);
  try {
    checkOnline();
    const match = getOpenFileHandleByPath(options.filePath);
    if (match) {
      const { handleId, handle } = match;
      const newBuffer = new Uint8Array(options.length);
      newBuffer.set(handle.buffer.subarray(0, Math.min(handle.buffer.length, options.length)));
      handle.buffer = newBuffer;
      handle.isDirty = true;
      await saveHandleToStorage(handleId, handle);
      onSuccess();
    } else {
      // Direct Truncate roundtrip (rare under standard FSP flows, but supported)
      const targetUrl = await getTargetUrl(options.fileSystemId, options.filePath);
      const credentials = await getAuth(options.fileSystemId);
      const response = await fetch(targetUrl, {
        headers: { "Authorization": credentials },
        credentials: "omit"
      });
      let data = new ArrayBuffer(0);
      if (response.ok) {
        data = await response.arrayBuffer();
      }
      const sliced = data.slice(0, options.length);
      await executeWebDAVWrite(options.fileSystemId, options.filePath, sliced);
      onSuccess();
    }
  } catch (err) {
    console.error("Truncate error:", err);
    onError(mapErrorToProviderError(err));
  }
});

// Create File Interception (Initializes empty resource on server)
chrome.fileSystemProvider.onCreateFileRequested.addListener(async (options, onSuccess, onError) => {
  console.log("CreateFile requested for path:", options.filePath);
  try {
    checkOnline();
    await executeWebDAVWrite(options.fileSystemId, options.filePath, new ArrayBuffer(0));
    onSuccess();
  } catch (err) {
    console.error("CreateFile error:", err);
    onError(mapErrorToProviderError(err));
  }
});

// Create Directory Interception
chrome.fileSystemProvider.onCreateDirectoryRequested.addListener(async (options, onSuccess, onError) => {
  console.log("CreateDirectory requested for path:", options.directoryPath);
  try {
    checkOnline();
    await executeWebDAVHttpCall(options.fileSystemId, options.directoryPath, "MKCOL");
    onSuccess();
  } catch (err) {
    console.error("CreateDirectory error:", err);
    onError(mapErrorToProviderError(err));
  }
});

// Delete Entry Interception (Files and directories)
chrome.fileSystemProvider.onDeleteEntryRequested.addListener(async (options, onSuccess, onError) => {
  console.log("DeleteEntry requested for path:", options.entryPath, "recursive:", options.recursive);
  try {
    checkOnline();
    await executeWebDAVHttpCall(options.fileSystemId, options.entryPath, "DELETE");
    onSuccess();
  } catch (err) {
    console.error("DeleteEntry error:", err);
    onError(mapErrorToProviderError(err));
  }
});

// Move Entry Interception (Renames and relocates files/folders)
chrome.fileSystemProvider.onMoveEntryRequested.addListener(async (options, onSuccess, onError) => {
  console.log("MoveEntry requested from:", options.sourcePath, "to:", options.targetPath);
  try {
    checkOnline();
    const destinationUrl = await getTargetUrl(options.fileSystemId, options.targetPath);
    await executeWebDAVHttpCall(options.fileSystemId, options.sourcePath, "MOVE", {
      "Destination": destinationUrl
    });
    onSuccess();
  } catch (err) {
    console.error("MoveEntry error:", err);
    onError(mapErrorToProviderError(err));
  }
});

// Copy Entry Interception (Copies files/folders on server side)
chrome.fileSystemProvider.onCopyEntryRequested.addListener(async (options, onSuccess, onError) => {
  console.log("CopyEntry requested from:", options.sourcePath, "to:", options.targetPath);
  try {
    checkOnline();
    const destinationUrl = await getTargetUrl(options.fileSystemId, options.targetPath);
    await executeWebDAVHttpCall(options.fileSystemId, options.sourcePath, "COPY", {
      "Destination": destinationUrl
    });
    onSuccess();
  } catch (err) {
    console.error("CopyEntry error:", err);
    onError(mapErrorToProviderError(err));
  }
});

// Clean up all cached file handles for a specific filesystem upon unmount
async function cleanupFileSystemHandles(fileSystemId) {
  try {
    const allData = await chrome.storage.local.get(null);
    for (const [key, value] of Object.entries(allData)) {
      if (key.startsWith("handle_") && value.fileSystemId === fileSystemId) {
        const handleId = parseInt(key.substring(7), 10);
        openFileHandles.delete(handleId);
        await chrome.storage.local.remove(key);
        console.log(`Cleaned up handle ${key} for unmounted filesystem ${fileSystemId}`);
      }
    }
  } catch (err) {
    console.error(`Failed to clean up handles for filesystem ${fileSystemId}:`, err);
  }
}

// Unmount Listener
chrome.fileSystemProvider.onUnmountRequested.addListener(async (options, onSuccess, onError) => {
  console.log("Unmount requested for file system:", options.fileSystemId);
  try {
    chrome.fileSystemProvider.unmount({ fileSystemId: options.fileSystemId }, async () => {
      if (chrome.runtime.lastError) {
        console.error("Unmount failed:", chrome.runtime.lastError.message);
        onError("FAILED");
      } else {
        console.log("Unmount successful.");
        await cleanupFileSystemHandles(options.fileSystemId);
        onSuccess();
      }
    });
  } catch (err) {
    console.error("onUnmountRequested exception:", err);
    onError("FAILED");
  }
});

// -------------------------------------------------------------
// Mount and Configure Requested Handlers (UI Setup Interface)
// -------------------------------------------------------------

// Listener for system/user-initiated mount requests (e.g. from Files app Services menu)
chrome.fileSystemProvider.onMountRequested.addListener((onSuccess, onError) => {
  console.log("onMountRequested triggered");
  pendingMountRequest = { success: onSuccess, error: onError };

  chrome.windows.create({
    url: chrome.runtime.getURL("ui/popup.html?mode=mount"),
    type: "popup",
    width: 390,
    height: 540
  }, (win) => {
    if (win) {
      activeWindowId = win.id;
      activeWindowType = "mount";
    }
  });
});

// Listener for configuring an existing mount from the Files App
chrome.fileSystemProvider.onConfigureRequested.addListener((options, onSuccess, onError) => {
  const { fileSystemId, requestId } = options;
  console.log(`onConfigureRequested triggered for system: ${fileSystemId}, requestId: ${requestId}`);
  pendingConfigureRequests.set(requestId, { success: onSuccess, error: onError });

  chrome.windows.create({
    url: chrome.runtime.getURL(`ui/popup.html?mode=configure&fileSystemId=${encodeURIComponent(fileSystemId)}&requestId=${requestId}`),
    type: "popup",
    width: 400,
    height: 530
  }, (win) => {
    if (win) {
      activeWindowId = win.id;
      activeWindowType = "configure";
      activeConfigureRequestId = requestId;
    }
  });
});

// Watch for configuration/mount window closures to notify the system of cancels/aborts
chrome.windows.onRemoved.addListener((windowId) => {
  if (windowId === activeWindowId) {
    if (activeWindowType === "mount") {
      if (pendingMountRequest) {
        console.log("Mount window closed before completion, reporting failure.");
        pendingMountRequest.error("FAILED");
        pendingMountRequest = null;
      }
    } else if (activeWindowType === "configure") {
      if (activeConfigureRequestId && pendingConfigureRequests.has(activeConfigureRequestId)) {
        console.log(`Configure window closed before completion for request ${activeConfigureRequestId}, reporting failure.`);
        const callbacks = pendingConfigureRequests.get(activeConfigureRequestId);
        callbacks.error("FAILED");
        pendingConfigureRequests.delete(activeConfigureRequestId);
      }
    }
    activeWindowId = null;
    activeWindowType = null;
    activeConfigureRequestId = null;
    activeValidationHost = null; // Reset validation host tracking on window close
  }
});

// WebRequest Authentication handler to suppress the browser popup dialog on 401s during validation
let activeValidationHost = null;

chrome.webRequest.onAuthRequired.addListener(
  (details, callback) => {
    if (activeValidationHost) {
      try {
        const urlObj = new URL(details.url);
        if (urlObj.hostname === activeValidationHost) {
          console.log(`onAuthRequired intercepted for validation host ${activeValidationHost}, cancelling request to suppress popup.`);
          callback({ cancel: true });
          return;
        }
      } catch (e) { }
    }
    callback({});
  },
  { urls: ["<all_urls>"] },
  ["asyncBlocking"]
);

// Listen for completion messages from the UI connection settings page
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "MOUNT_COMPLETED") {
    if (pendingMountRequest) {
      if (message.status === "success") {
        console.log("Mount request completed successfully.");
        pendingMountRequest.success();
      } else {
        console.error("Mount request failed:", message.error);
        pendingMountRequest.error("FAILED");
      }
      pendingMountRequest = null;
    }
    activeWindowId = null;
    activeWindowType = null;
    activeValidationHost = null;
    sendResponse({ status: "ok" });
  } else if (message.type === "CONFIGURE_COMPLETED") {
    const reqId = parseInt(message.requestId, 10);
    if (pendingConfigureRequests.has(reqId)) {
      const callbacks = pendingConfigureRequests.get(reqId);
      if (message.status === "success") {
        console.log(`Configure request ${reqId} completed successfully.`);
        callbacks.success();
      } else {
        console.error(`Configure request ${reqId} failed.`);
        callbacks.error("FAILED");
      }
      pendingConfigureRequests.delete(reqId);
    }
    activeWindowId = null;
    activeWindowType = null;
    activeConfigureRequestId = null;
    activeValidationHost = null;
    sendResponse({ status: "ok" });
  } else if (message.type === "PREPARE_VALIDATION") {
    activeValidationHost = message.host;
    console.log(`Prepared validation for host: ${activeValidationHost}`);
    sendResponse({ status: "ok" });
  } else if (message.type === "CLEAN_VALIDATION") {
    activeValidationHost = null;
    console.log("Cleaned validation host.");
    sendResponse({ status: "ok" });
  }
});

chrome.runtime.onInstalled.addListener(() => {
  console.log("WebDAV Drive Extension installed.");
});
