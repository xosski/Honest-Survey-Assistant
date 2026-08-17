"use strict";

const status = document.getElementById("status");

async function activeTab() {
  return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
}

async function sendToPage(message) {
  const tab = await activeTab();
  if (!tab?.id || !/^https?:/.test(tab.url || "")) throw new Error("Open a normal web page first.");
  await waitForPage(tab.id);
  return chrome.tabs.sendMessage(tab.id, message);
}

async function injectPageScripts(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: ["iis-fish-bridge.js"],
    world: "MAIN",
  });
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: ["engine.js", "content.js"],
    world: "ISOLATED",
  });
}

async function waitForPage(tabId) {
  let injectionError = null;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const response = await chrome.tabs.sendMessage(tabId, { type: "PING" });
      if (response?.ready) return;
    } catch (error) {
      injectionError = error;
      // The survey or its content script may still be loading.
    }
    if (attempt === 0 || attempt === 8) {
      try {
        await injectPageScripts(tabId);
      } catch (error) {
        injectionError = error;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(
    `Cannot access this survey page. Check the extension's site access and try again.${
      injectionError?.message ? ` (${injectionError.message})` : ""
    }`,
  );
}

document.getElementById("review").addEventListener("click", async () => {
  try {
    await sendToPage({ type: "RUN_REVIEW" });
    window.close();
  } catch (error) {
    status.textContent = error.message;
  }
});

document.getElementById("autonomous").addEventListener("click", async () => {
  if (!confirm("Autonomous mode can submit this survey. Continue?")) return;
  try {
    const tab = await activeTab();
    if (!tab?.id || !/^https?:/.test(tab.url || "")) throw new Error("Open a normal web page first.");
    await waitForPage(tab.id);
    const { settings = { minConfidence: 0.85, maxPages: 25 } } =
      await chrome.storage.local.get("settings");
    await chrome.runtime.sendMessage({
      type: "START_RUN",
      tabId: tab.id,
      minConfidence: settings.minConfidence,
      maxPages: settings.maxPages,
    });
    await chrome.tabs.sendMessage(tab.id, {
      type: "RUN_AUTONOMOUS",
      run: { ...settings, pages: 0 },
    });
    window.close();
  } catch (error) {
    status.textContent = error.message;
  }
});

document.getElementById("settings").addEventListener("click", () => chrome.runtime.openOptionsPage());
