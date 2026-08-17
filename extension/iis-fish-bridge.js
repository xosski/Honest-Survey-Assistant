"use strict";

(() => {
  if (window.__honestSurveyAssistantIISFishBridge) return;
  window.__honestSurveyAssistantIISFishBridge = true;

  document.addEventListener("honest-survey-assistant:iis-fish-request", (event) => {
    let request;
    try {
      request = JSON.parse(event.detail);
    } catch (_error) {
      return;
    }

    const respond = (response) => {
      document.dispatchEvent(
        new CustomEvent("honest-survey-assistant:iis-fish-response", {
          detail: JSON.stringify({ id: request.id, ...response }),
        }),
      );
    };

    try {
      if (!window.IISFish) return respond({ ok: true, data: null });
      if (request.action === "input") {
        return respond({ ok: true, data: window.IISFish.input() || null });
      }
      if (request.action === "output") {
        Promise.resolve(window.IISFish.output(request.data))
          .then(() => respond({ ok: true }))
          .catch((error) => respond({ ok: false, error: error.message }));
        return;
      }
      respond({ ok: false, error: "Unknown IISFish bridge action" });
    } catch (error) {
      respond({ ok: false, error: error.message });
    }
  });
})();
