"use strict";

const DEFAULT_PROFILE = {
  name: "",
  age: null,
  city: "",
  state: "",
  occupation: "",
  industry: "",
  household_size: null,
  dependent_children_under_18: null,
  interests: [],
  narrative: "",
  facts: {},
};
const DEFAULT_SETTINGS = {
  minConfidence: 0.85,
  maxPages: 25,
  allowTermsAcceptance: false,
  enablePerseus: false,
  allowProfileExtrapolation: false,
  perseusEndpoint: "http://127.0.0.1:8765/v1/survey-answer",
  perseusModel: "llama3.3",
};

function localPerseusEndpoint(value) {
  const endpoint = new URL(value || DEFAULT_SETTINGS.perseusEndpoint);
  if (
    endpoint.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname)
  ) {
    throw new Error("Perseus endpoint must use HTTP on this computer only.");
  }
  return endpoint.href;
}

async function getRuns() {
  return (await chrome.storage.session.get("runs")).runs || {};
}

async function setRun(tabId, state) {
  const runs = await getRuns();
  if (state) runs[tabId] = state;
  else delete runs[tabId];
  await chrome.storage.session.set({ runs });
}

async function commitDecisions(decisions) {
  const { memory = {}, unresolved = {} } = await chrome.storage.local.get(["memory", "unresolved"]);
  for (const decision of decisions || []) {
    const questionKey = decision.questionKey;
    if (!questionKey) continue;
    const previous = memory[questionKey];
    memory[questionKey] = {
      questionKey,
      question: decision.question,
      source: decision.source.replace(/^memory → /, ""),
      answer: decision.answer,
      completions: (previous?.completions || 0) + 1,
      updatedAt: new Date().toISOString(),
    };
    delete unresolved[questionKey];
  }
  await chrome.storage.local.set({ memory, unresolved });
}

async function recordUnresolved(items) {
  const { unresolved = {} } = await chrome.storage.local.get("unresolved");
  for (const item of items || []) {
    if (!item.questionKey) continue;
    const previous = unresolved[item.questionKey];
    unresolved[item.questionKey] = {
      questionKey: item.questionKey,
      question: item.question,
      options: item.options || [],
      sightings: (previous?.sightings || 0) + 1,
      lastSeenAt: new Date().toISOString(),
    };
  }
  await chrome.storage.local.set({ unresolved });
}

function addPending(run, decisions) {
  const byQuestion = new Map(run.pending.map((item) => [item.questionKey, item]));
  for (const item of decisions) byQuestion.set(item.questionKey, item);
  run.pending = [...byQuestion.values()];
}

chrome.runtime.onInstalled.addListener(async () => {
  const stored = await chrome.storage.local.get(["profile", "memory", "unresolved", "settings"]);
  await chrome.storage.local.set({
    profile: { ...DEFAULT_PROFILE, ...(stored.profile || {}) },
    memory: stored.memory || {},
    unresolved: stored.unresolved || {},
    settings: { ...DEFAULT_SETTINGS, ...(stored.settings || {}) },
  });
});

chrome.tabs.onRemoved.addListener((tabId) => setRun(tabId, null));

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (message.type === "START_RUN") {
      await setRun(message.tabId, {
        mode: "autonomous",
        minConfidence: message.minConfidence,
        maxPages: message.maxPages,
        pages: 0,
        pending: [],
        awaitingCompletion: false,
      });
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "ASK_PERSEUS") {
      const response = await fetch(localPerseusEndpoint(message.endpoint), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: String(message.question || "").slice(0, 2000),
          options: (message.options || []).slice(0, 100).map((option) => String(option).slice(0, 500)),
          profile: message.profile || {},
          allowProfileExtrapolation: message.allowProfileExtrapolation === true,
          model: String(message.model || DEFAULT_SETTINGS.perseusModel).slice(0, 100),
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error(`Perseus bridge returned HTTP ${response.status}.`);
      sendResponse(await response.json());
      return;
    }

    const tabId = sender.tab?.id ?? message.tabId;
    const runs = await getRuns();
    const run = runs[tabId];
    if (message.type === "GET_RUN") {
      if (run?.awaitingCompletion) {
        await commitDecisions(run.pending);
        await setRun(tabId, null);
        sendResponse({ completed: true, learned: run.pending.length });
      } else {
        sendResponse({ run: run || null });
      }
    } else if (message.type === "RECORD_DECISIONS" && run) {
      addPending(run, message.decisions);
      await setRun(tabId, run);
      sendResponse({ run });
    } else if (message.type === "RECORD_PAGE" && run) {
      addPending(run, message.decisions);
      run.pages += 1;
      await setRun(tabId, run);
      sendResponse({ run });
    } else if (message.type === "AWAIT_COMPLETION" && run) {
      run.awaitingCompletion = true;
      await setRun(tabId, run);
      sendResponse({ ok: true });
    } else if (message.type === "COMPLETE_RUN" && run) {
      await commitDecisions(run.pending);
      await setRun(tabId, null);
      sendResponse({ learned: run.pending.length });
    } else if (message.type === "STOP_RUN") {
      await setRun(tabId, null);
      sendResponse({ ok: true });
    } else if (message.type === "LEARN_DECISIONS") {
      await commitDecisions(message.decisions);
      sendResponse({ learned: message.decisions.length });
    } else if (message.type === "RECORD_UNRESOLVED") {
      await recordUnresolved(message.items);
      sendResponse({ recorded: message.items?.length || 0 });
    }
  })().catch((error) => sendResponse({ error: error.message }));
  return true;
});
