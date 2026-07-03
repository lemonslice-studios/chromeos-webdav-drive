// ui/popup.js

document.addEventListener('DOMContentLoaded', async () => {
  const mountForm = document.getElementById('mountForm');
  const davUrlInput = document.getElementById('davUrl');
  const davUserInput = document.getElementById('davUser');
  const davPasswordInput = document.getElementById('davPassword');
  const urlError = document.getElementById('urlError');
  const statusContainer = document.getElementById('statusMessage');
  const statusText = statusContainer.querySelector('.status-text');
  const mountBtn = document.getElementById('mountBtn');
  const mountBtnSpan = mountBtn.querySelector('span');
  const cardSubtitle = document.querySelector('.subtitle');

  // Parse URL search parameters to check mode and filesystem/request IDs
  const urlParams = new URLSearchParams(window.location.search);
  const mode = urlParams.get('mode') || 'mount'; // 'mount' or 'configure'
  const fileSystemIdParam = urlParams.get('fileSystemId');
  const requestIdParam = urlParams.get('requestId');

  let fileSystemId = fileSystemIdParam;
  const isConfigureMode = (mode === 'configure' && fileSystemId);

  // If in configure mode, load connection details and update UI labels
  if (isConfigureMode) {
    if (cardSubtitle) {
      cardSubtitle.textContent = 'Configure WebDAV connection settings';
    }
    if (mountBtnSpan) {
      mountBtnSpan.textContent = 'Save Connection';
    }

    try {
      const data = await chrome.storage.local.get(fileSystemId);
      const conn = data[fileSystemId];
      if (conn) {
        davUrlInput.value = conn.url || '';
        davUserInput.value = conn.username || '';
        davPasswordInput.value = conn.password || '';
      }
    } catch (err) {
      console.warn("Failed to load existing configuration:", err);
    }
  }

  // Input listeners to clear error messages
  davUrlInput.addEventListener('input', () => {
    urlError.textContent = '';
    davUrlInput.style.borderColor = '';
  });

  mountForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const rawUrl = davUrlInput.value.trim();
    let username = davUserInput.value.trim();
    let password = davPasswordInput.value.trim();

    // Parse and clean the URL (strip embedded credentials for security)
    let cleanedUrl = rawUrl;
    try {
      const urlObj = new URL(rawUrl);
      if (urlObj.username || urlObj.password) {
        if (!username && urlObj.username) {
          username = decodeURIComponent(urlObj.username);
          davUserInput.value = username;
        }
        if (!password && urlObj.password) {
          password = decodeURIComponent(urlObj.password);
          davPasswordInput.value = password;
        }
        urlObj.username = '';
        urlObj.password = '';
        cleanedUrl = urlObj.toString();
        davUrlInput.value = cleanedUrl; // Update input field to show the clean URL
      }
    } catch (err) {
      urlError.textContent = 'Invalid URL structure';
      davUrlInput.style.borderColor = 'var(--text-error)';
      davUrlInput.focus();
      return;
    }

    // 1. Validate that the URL begins with https://
    if (!cleanedUrl.toLowerCase().startsWith('https://')) {
      urlError.textContent = 'URL must begin with https:// for secure transport';
      davUrlInput.style.borderColor = 'var(--text-error)';
      davUrlInput.focus();
      return;
    }

    // Determine displayName dynamically from the host if not already set
    let displayName = "WebDAV Remote";
    try {
      const urlObj = new URL(cleanedUrl);
      displayName = `WebDAV: ${urlObj.hostname}`;
    } catch (e) {
      displayName = "WebDAV Remote";
    }

    // Prepare UI state for loading
    mountBtn.disabled = true;
    statusContainer.style.display = 'flex';

    // Reset status styles from any previous failed attempts
    statusContainer.style.background = '';
    statusContainer.style.borderColor = '';
    statusText.style.color = '';
    const statusIcon = statusContainer.querySelector('.status-icon');
    if (statusIcon) statusIcon.style.display = 'block';

    statusText.textContent = 'Verifying connection to WebDAV server...';

    // Register temporary netRequest rule for the validation host
    let host = "";
    try {
      const urlObj = new URL(cleanedUrl);
      host = urlObj.hostname;
    } catch (e) { }

    if (host) {
      try {
        await chrome.runtime.sendMessage({
          type: "PREPARE_VALIDATION",
          host: host
        });
      } catch (e) {
        console.warn("Failed to register validation rule, proceeding anyway:", e);
      }
    }

    // Verify connection details before mounting/saving
    try {
      // Generate Unicode-safe basic auth header
      const bytes = new TextEncoder().encode(`${username}:${password}`);
      let binary = "";
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const authHeader = `Basic ${btoa(binary)}`;

      const body = `<?xml version="1.0" encoding="utf-8" ?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:resourcetype/>
  </d:prop>
</d:propfind>`;

      const response = await fetch(cleanedUrl, {
        method: "PROPFIND",
        headers: {
          "Authorization": authHeader,
          "Depth": "0",
          "Content-Type": 'application/xml; charset="utf-8"'
        },
        body: body,
        credentials: "omit"
      });

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new Error("Invalid username or password");
        } else if (response.status === 404) {
          throw new Error("WebDAV endpoint URL not found (404)");
        } else {
          throw new Error(`Server returned HTTP ${response.status}`);
        }
      }

      // Clean up temporary validation rules (any saved connections will be registered permanently later)
      try {
        await chrome.runtime.sendMessage({ type: "CLEAN_VALIDATION" });
      } catch (e) { }
    } catch (err) {
      console.warn("Connection validation failed:", err);

      // Clean up temporary validation rules
      try {
        await chrome.runtime.sendMessage({ type: "CLEAN_VALIDATION" });
      } catch (e) { }

      let errMsg = err.message || err;
      if (err instanceof TypeError) {
        errMsg = "Failed to connect to server. Check URL or internet connection.";
      }

      // Update UI with connection failure state using M3 error styling
      statusText.textContent = `Connection Failed: ${errMsg}`;
      statusContainer.style.background = 'var(--md-sys-color-error-container)';
      statusContainer.style.borderColor = 'var(--md-sys-color-error)';
      statusText.style.color = 'var(--md-sys-color-on-error-container)';
      if (statusIcon) statusIcon.style.display = 'none';

      mountBtn.disabled = false;
      return; // Stop here, do not save or mount
    }

    if (isConfigureMode) {
      statusText.textContent = 'Updating connection settings...';

      try {
        // Save connection parameters to chrome.storage.local
        await chrome.storage.local.set({
          [fileSystemId]: {
            url: cleanedUrl,
            username: username,
            password: password,
            displayName: displayName
          }
        });

        // Notify the service worker that the configuration update is complete
        chrome.runtime.sendMessage({
          type: "CONFIGURE_COMPLETED",
          status: "success",
          requestId: requestIdParam
        }, () => {
          statusText.textContent = 'Configuration updated successfully! Closing...';
          setTimeout(() => {
            window.close();
          }, 500);
        });
      } catch (err) {
        console.warn("Storage update error:", err);
        statusText.textContent = `Error: ${err.message || err}`;
        mountBtn.disabled = false;

        // Notify failure to service worker
        chrome.runtime.sendMessage({
          type: "CONFIGURE_COMPLETED",
          status: "failed",
          requestId: requestIdParam
        });
      }
    } else {
      // Mount mode: generate a dynamic fileSystemId if not already provided
      if (!fileSystemId) {
        fileSystemId = "webdav_" + Date.now();
      }

      statusText.textContent = 'Saving connection settings...';

      try {
        await chrome.storage.local.set({
          [fileSystemId]: {
            url: cleanedUrl,
            username: username,
            password: password,
            displayName: displayName
          }
        });

        statusText.textContent = 'Mounting drive to Files App...';

        // Request ChromeOS FSP mount
        chrome.fileSystemProvider.mount({
          fileSystemId: fileSystemId,
          displayName: displayName,
          writable: true,
          supportsNotifyTag: false
        }, () => {
          if (chrome.runtime.lastError) {
            console.error("Mount Failed:", chrome.runtime.lastError.message);
            statusText.textContent = `Mount Failed: ${chrome.runtime.lastError.message}`;
            statusContainer.style.background = 'var(--md-sys-color-error-container)';
            statusContainer.style.borderColor = 'var(--md-sys-color-error)';
            statusText.style.color = 'var(--md-sys-color-on-error-container)';
            if (statusIcon) statusIcon.style.display = 'none';

            mountBtn.disabled = false;

            // Notify failure to service worker
            chrome.runtime.sendMessage({
              type: "MOUNT_COMPLETED",
              status: "failed",
              error: chrome.runtime.lastError.message
            });
          } else {
            statusText.textContent = 'Mount Successful! Closing...';

            // Notify success to service worker
            chrome.runtime.sendMessage({
              type: "MOUNT_COMPLETED",
              status: "success"
            }, () => {
              setTimeout(() => {
                window.close();
              }, 500);
            });
          }
        });
      } catch (err) {
        console.warn("Storage error:", err);
        statusText.textContent = `Error: ${err.message || err}`;
        mountBtn.disabled = false;

        // Notify failure to service worker
        chrome.runtime.sendMessage({
          type: "MOUNT_COMPLETED",
          status: "failed",
          error: err.message || err
        });
      }
    }
  });

  // Handle footer buttons opening in new tabs
  document.querySelectorAll('.footer-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const url = btn.getAttribute('href');
      if (url) {
        chrome.tabs.create({ url });
      }
    });
  });
});
