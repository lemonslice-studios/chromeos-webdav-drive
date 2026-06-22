// ui/popup.js

document.addEventListener('DOMContentLoaded', () => {
  const mountForm = document.getElementById('mountForm');
  const davUrlInput = document.getElementById('davUrl');
  const davUserInput = document.getElementById('davUser');
  const davPasswordInput = document.getElementById('davPassword');
  const urlError = document.getElementById('urlError');
  const statusContainer = document.getElementById('statusMessage');
  const statusText = statusContainer.querySelector('.status-text');
  const mountBtn = document.getElementById('mountBtn');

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

    // Prepare UI state for loading
    mountBtn.disabled = true;
    statusContainer.style.display = 'flex';
    statusText.textContent = 'Saving connection settings...';

    const fileSystemId = "webdav_primary_share";
    const displayName = "WebDAV Remote";

    // 2. Save connection parameters to chrome.storage.local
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

      // 3. Request ChromeOS FSP mount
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
        } else {
          statusText.textContent = 'Mount Successful! Closing...';
          setTimeout(() => {
            window.close();
          }, 500);
        }
      });
    } catch (err) {
      console.error("Storage error:", err);
      statusText.textContent = `Error: ${err.message || err}`;
      mountBtn.disabled = false;
    }
  });
});
