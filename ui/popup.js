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
      console.error("Failed to load existing configuration:", err);
    }
  }

  // Input listeners to clear error messages
  davUrlInput.addEventListener('input', () => {
    urlError.textContent = '';
    davUrlInput.style.borderColor = '';
  });

  mountForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const url = davUrlInput.value.trim();
    const username = davUserInput.value.trim();
    const password = davPasswordInput.value.trim();

    // 1. Validate that the URL begins with https://
    if (!url.toLowerCase().startsWith('https://')) {
      urlError.textContent = 'URL must begin with https:// for secure transport';
      davUrlInput.style.borderColor = 'var(--text-error)';
      davUrlInput.focus();
      return;
    }

    // Determine displayName dynamically from the host if not already set
    let displayName = "WebDAV Remote";
    try {
      const urlObj = new URL(url);
      displayName = `WebDAV: ${urlObj.hostname}`;
    } catch (e) {
      displayName = "WebDAV Remote";
    }

    // Prepare UI state for loading
    mountBtn.disabled = true;
    statusContainer.style.display = 'flex';

    if (isConfigureMode) {
      statusText.textContent = 'Updating connection settings...';
      
      try {
        // Save connection parameters to chrome.storage.local
        await chrome.storage.local.set({
          [fileSystemId]: {
            url: url,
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
        console.error("Storage update error:", err);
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
            url: url,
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
            statusContainer.style.background = 'rgba(248, 113, 113, 0.1)';
            statusContainer.style.borderColor = 'rgba(248, 113, 113, 0.2)';
            const statusIcon = statusContainer.querySelector('.status-icon');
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
        console.error("Storage error:", err);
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
});
