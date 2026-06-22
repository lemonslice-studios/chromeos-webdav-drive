// service_worker.js - QuietTech WebDAV Drive Service Worker

console.log("QuietTech WebDAV Drive service worker initialized.");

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
  return conn;
}

// Generate the Basic auth header
function getAuthHeader(username, password) {
  const creds = btoa(`${username}:${password}`);
  return `Basic ${creds}`;
}

// Map JavaScript errors to Chrome FSP expected error strings
function mapErrorToProviderError(err) {
  const msg = err.message || "";
  if (msg === "NOT_FOUND") return "NOT_FOUND";
  if (msg === "ACCESS_DENIED") return "ACCESS_DENIED";
  if (msg === "IO") return "IO";
  return "FAILED";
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
    } catch (e) {}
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
      } catch (e) {}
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
// WebDAV PROPFIND Request Logic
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
    body: body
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

// -------------------------------------------------------------
// Chrome File System Provider (FSP) Listeners
// -------------------------------------------------------------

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
    onSuccess({
      isDirectory: meta.isDirectory,
      name: meta.name,
      size: meta.size,
      modificationTime: meta.modificationTime
    });
  } catch (err) {
    console.error("onGetMetadataRequested error:", err);
    onError(mapErrorToProviderError(err));
  }
});

// Directory Content Interception
chrome.fileSystemProvider.onReadDirectoryRequested.addListener(async (options, onSuccess, onError) => {
  console.log("Directory read requested for:", options.directoryPath);
  try {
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
      
    onSuccess(filteredList, false); // false signifies pagination complete
  } catch (err) {
    console.error("onReadDirectoryRequested error:", err);
    onError(mapErrorToProviderError(err));
  }
});

// Unmount Listener
chrome.fileSystemProvider.onUnmountRequested.addListener(async (options, onSuccess, onError) => {
  console.log("Unmount requested for file system:", options.fileSystemId);
  try {
    chrome.fileSystemProvider.unmount({ fileSystemId: options.fileSystemId }, () => {
      if (chrome.runtime.lastError) {
        console.error("Unmount failed:", chrome.runtime.lastError.message);
        onError("FAILED");
      } else {
        console.log("Unmount successful.");
        onSuccess();
      }
    });
  } catch (err) {
    console.error("onUnmountRequested exception:", err);
    onError("FAILED");
  }
});

chrome.runtime.onInstalled.addListener(() => {
  console.log("QuietTech WebDAV Drive Extension installed.");
});
