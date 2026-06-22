// service_worker.js - QuietTech WebDAV Drive Service Worker
console.log("QuietTech WebDAV Drive service worker initialized.");

chrome.runtime.onInstalled.addListener(() => {
  console.log("QuietTech WebDAV Drive Extension installed.");
});
