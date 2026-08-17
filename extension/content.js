"use strict";

(() => {
  const ownsSurveyFrames =
    window.top === window &&
    document.querySelector(
      "frame#mainFrame, iframe#mainFrame, frame[name='mainFrame'], iframe[name='mainFrame']",
    );
  if (ownsSurveyFrames || window.__honestSurveyAssistantLoaded) return;
  window.__honestSurveyAssistantLoaded = true;
  const engine = globalThis.SurveyAssistantEngine;

  const visible = (element) =>
    !element.disabled &&
    element.type !== "hidden" &&
    Boolean(element.offsetWidth || element.offsetHeight || element.getClientRects().length);
  const text = (element) => (element?.innerText || element?.textContent || "").trim();
  const bridgeEvent = "honest-survey-assistant:iis-fish-request";
  const bridgeResponseEvent = "honest-survey-assistant:iis-fish-response";
  let lastPerseusError = "";

  function bridgeRequest(action, data, timeout = 1500) {
    return new Promise((resolve, reject) => {
      const id = `${Date.now()}-${Math.random()}`;
      const timer = setTimeout(() => {
        document.removeEventListener(bridgeResponseEvent, receive);
        reject(new Error("IISFish bridge timed out"));
      }, timeout);
      function receive(event) {
        let response;
        try {
          response = JSON.parse(event.detail);
        } catch (_error) {
          return;
        }
        if (response.id !== id) return;
        clearTimeout(timer);
        document.removeEventListener(bridgeResponseEvent, receive);
        if (response.ok) resolve(response.data);
        else reject(new Error(response.error || "IISFish bridge failed"));
      }
      document.addEventListener(bridgeResponseEvent, receive);
      document.dispatchEvent(
        new CustomEvent(bridgeEvent, { detail: JSON.stringify({ id, action, data }) }),
      );
    });
  }

  function plainText(value) {
    const container = document.createElement("div");
    container.innerHTML = String(value || "");
    return text(container);
  }

  async function readIISFish() {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      try {
        const data = await bridgeRequest("input");
        if (data) return data;
      } catch (_error) {
        // IISFish can exist before PlayerJson and the page layout are ready.
      }
      const loading = document.querySelector(
        ".iisSharky-loading-BaseAnimation, [name='PlayerJson']",
      );
      if (!loading) return null;
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    return null;
  }

  function scanIISFish(data) {
    const controls = [];
    for (const [questionIndex, question] of (data.questions || []).entries()) {
      const questionText = plainText(question.text);
      if (["single", "multiple"].includes(question.type)) {
        const answers = (question.answers || []).filter((answer) => !answer.isHeader);
        controls.push({
          kind: `fish-${question.type}`,
          question: questionText,
          options: answers.map((answer) => plainText(answer.text)),
          responses: answers,
          fishQuestionIndex: questionIndex,
          fishQuestionType: question.type,
        });
      } else if (["open", "numeric"].includes(question.type)) {
        controls.push({
          kind: "fish-text",
          question: questionText,
          options: [],
          inputName: question.inputName,
          fishQuestionIndex: questionIndex,
          fishQuestionType: question.type,
        });
      } else if (question.type === "loop") {
        for (const scale of question.scales || []) {
          const scaleText = plainText(scale.text);
          for (const [iterationIndex, iteration] of (scale.iterations || []).entries()) {
            const responses = Array.isArray(iteration) ? iteration : [iteration];
            const iterationText = plainText(question.answers?.[iterationIndex]?.text);
            const prompt = [iterationText || questionText, scaleText].filter(Boolean).join(" — ");
            if (["single", "multiple"].includes(scale.type)) {
              const answers = (scale.answers || []).filter((answer) => !answer.isHeader);
              controls.push({
                kind: `fish-${scale.type}`,
                question: prompt,
                options: answers.map((answer) => plainText(answer.text)),
                responses,
                fishQuestionIndex: questionIndex,
                fishQuestionType: "loop",
              });
            } else if (["open", "numeric"].includes(scale.type) && responses[0]?.inputName) {
              controls.push({
                kind: "fish-text",
                question: prompt,
                options: [],
                inputName: responses[0].inputName,
                fishQuestionIndex: questionIndex,
                fishQuestionType: "loop",
              });
            }
          }
        }
      }
    }
    return controls.filter((control) => control.question && (control.inputName || control.options.length));
  }

  async function askPerseus(control, profile, settings) {
    if (settings.enablePerseus !== true) return null;
    const response = await chrome.runtime.sendMessage({
      type: "ASK_PERSEUS",
      question: control.question,
      options: control.options,
      profile,
      allowProfileExtrapolation: settings.allowProfileExtrapolation === true,
      endpoint: settings.perseusEndpoint,
      model: settings.perseusModel,
    });
    if (response?.error) {
      lastPerseusError = response.error;
      return null;
    }
    if (!response?.decision) return null;
    if (!control.options.length) {
      const answer = String(response.decision.answer || "").trim();
      if (!answer || Array.isArray(response.decision.answer)) return null;
      return {
        question: control.question,
        answer,
        source: "perseus.profile-grounded-draft",
        confidence: Math.min(0.89, Number(response.decision.confidence) || 0),
      };
    }
    const proposed = Array.isArray(response.decision.answer)
      ? response.decision.answer
      : [response.decision.answer];
    const matched = proposed
      .map((answer) =>
        control.options.find((option) => engine.normalize(option) === engine.normalize(answer)),
      )
      .filter(Boolean);
    if (matched.length !== proposed.length) return null;
    return {
      question: control.question,
      answer: Array.isArray(response.decision.answer) ? matched : matched[0],
      source: "perseus.profile-grounded",
      confidence: Math.min(0.96, Number(response.decision.confidence) || 0),
    };
  }

  async function buildIISFishPlan(data, minConfidence) {
    lastPerseusError = "";
    const { profile = {}, memory = {}, settings = {} } = await chrome.storage.local.get([
      "profile",
      "memory",
      "settings",
    ]);
    const plan = [];
    const unresolved = [];
    for (const control of scanIISFish(data)) {
      const decision =
        engine.answerQuestion(control.question, control.options, profile, memory, settings) ||
        (await askPerseus(control, profile, settings));
      if (decision && decision.confidence >= minConfidence) plan.push({ control, decision });
      else unresolved.push(control);
    }
    if (unresolved.length) recordUnresolved(unresolved);
    return plan;
  }

  function iisFishPayload(data, plan) {
    const grouped = new Map();
    for (const { control, decision } of plan) {
      const answers = Array.isArray(decision.answer) ? decision.answer : [decision.answer];
      const responses = [];
      if (control.kind === "fish-text") {
        responses.push({ inputName: control.inputName, inputValue: String(answers[0]) });
      } else {
        for (const answer of answers) {
          const index = control.options.findIndex(
            (option) => engine.normalize(option) === engine.normalize(answer),
          );
          if (index >= 0 && control.responses[index]) {
            responses.push({
              inputName: control.responses[index].inputName,
              inputValue: control.responses[index].inputValue,
            });
          }
        }
      }
      if (!responses.length) continue;
      const entry = grouped.get(control.fishQuestionIndex) || {
        type: control.fishQuestionType,
        responses: [],
      };
      entry.responses.push(...responses);
      grouped.set(control.fishQuestionIndex, entry);
    }
    return (data.questions || []).map((question, index) =>
      grouped.get(index) || { type: question.type, responses: [] },
    );
  }

  function isIISFishCompletion(data) {
    const questions = data.questions || [];
    return Boolean(
      questions.length &&
      questions.every((question) => question.type === "info") &&
      questions.some((question) =>
        /endofscreen|thank you|survey (is )?(complete|completed)|responses? (have|has) been recorded/i.test(
          `${question.name || ""} ${plainText(question.text)}`,
        ),
      ),
    );
  }

  function labelFor(element) {
    if (element.labels?.length) return text(element.labels[0]);
    const labelledBy = element.getAttribute("aria-labelledby");
    if (labelledBy) {
      const label = labelledBy
        .split(/\s+/)
        .map((id) => text(document.getElementById(id)))
        .filter(Boolean)
        .join(" ");
      if (label) return label;
    }
    return (
      element.getAttribute("aria-label") ||
      element.placeholder ||
      element.name ||
      element.id ||
      ""
    ).trim();
  }

  function questionFor(element) {
    const fieldset = element.closest("fieldset, [role='group'], [role='radiogroup']");
    const heading = fieldset?.querySelector(":scope > legend, :scope > [role='heading']");
    return text(heading) || fieldset?.getAttribute("aria-label") || labelFor(element);
  }

  function scanGridProgressiveControls() {
    return [...document.querySelectorAll(".GridProgressive")].flatMap((root) => {
      const statement = root.querySelector(
        ".prog-the-statement-inner-frame .mrQuestionText, .prog-the-statement-inner-frame",
      );
      const answers = [...root.querySelectorAll(".prog-answers-row .prog-the-answer-container")].filter(visible);
      if (!text(statement) || !answers.length) return [];
      const checkbox = root.classList.contains("prog-type-checkbox");
      return [{
        kind: checkbox ? "custom-checkbox" : "custom-radio",
        question: text(statement),
        elements: answers,
        options: answers.map((answer) =>
          text(answer.querySelector(".prog-the-answer .mrQuestionText")) || text(answer),
        ),
        progressive: true,
      }];
    });
  }

  function scanScreeningControls() {
    const question = text(document.querySelector(".question-title-frontend"));
    const inputs = [...document.querySelectorAll(
      "[id^='actualQuestionPanel'] input[type='radio'], [id^='actualQuestionPanel'] input[type='checkbox']",
    )].filter((element) => !element.disabled);
    if (!question || !inputs.length) return [];

    const controls = [];
    const grouped = new Set();
    for (const element of inputs) {
      const kind = element.type.toLowerCase();
      const group = inputs.filter(
        (other) => other.type === kind && other.name && other.name === element.name,
      );
      const members = group.length ? group : [element];
      const key = `${kind}:${element.name || element.id}`;
      if (grouped.has(key)) continue;
      grouped.add(key);
      controls.push({
        kind,
        question,
        elements: members,
        options: members.map((item) => labelFor(item) || item.value),
      });
    }
    return controls;
  }

  function scanControls() {
    const controls = [...document.querySelectorAll("input, select, textarea")].filter(
      (element) =>
        visible(element) &&
        !element.closest(".GridProgressive .mrQuestionTable") &&
        !element.closest(".screening-body [id^='actualQuestionPanel']"),
    );
    controls.forEach((element, index) => {
      element.dataset.surveyAssistantId = `sa-${index}`;
    });
    const output = [];
    const grouped = new Set();

    for (const element of controls) {
      const tag = element.tagName.toLowerCase();
      const kind = tag === "select" ? "select" : tag === "textarea" ? "text" : element.type.toLowerCase();
      if (["submit", "button", "reset", "file", "password", "image"].includes(kind)) continue;

      if (["radio", "checkbox"].includes(kind)) {
        const container = element.closest("fieldset, [role='group'], [role='radiogroup']");
        let group = controls.filter(
          (other) =>
            other.type === kind &&
            ((container && other.closest("fieldset, [role='group'], [role='radiogroup']") === container) ||
              (!container && element.name && other.name === element.name)),
        );
        if (!group.length) group = [element];
        const key = group.map((item) => item.dataset.surveyAssistantId).join("|");
        if (grouped.has(key)) continue;
        grouped.add(key);
        output.push({
          kind,
          question: questionFor(element),
          elements: group,
          options: group.map((item) => labelFor(item) || item.value),
        });
        continue;
      }

      output.push({
        kind,
        question: questionFor(element),
        elements: [element],
        options:
          kind === "select"
            ? [...element.options].filter((option) => option.value).map((option) => text(option))
            : [],
      });
    }
    return output.concat(scanScreeningControls(), scanGridProgressiveControls());
  }

  async function buildPlan(minConfidence = 0) {
    lastPerseusError = "";
    const { profile = {}, memory = {}, settings = {} } = await chrome.storage.local.get([
      "profile",
      "memory",
      "settings",
    ]);
    const plan = [];
    const unresolved = [];
    for (const control of scanControls()) {
      const decision =
        engine.answerQuestion(control.question, control.options, profile, memory, settings) ||
        (await askPerseus(control, profile, settings));
      if (decision && decision.confidence >= minConfidence) plan.push({ control, decision });
      else unresolved.push(control);
    }
    if (unresolved.length) recordUnresolved(unresolved);
    return plan;
  }

  function recordUnresolved(controls) {
    chrome.runtime.sendMessage({
      type: "RECORD_UNRESOLVED",
      items: controls.map((control) => ({
        question: control.question,
        questionKey: engine.normalize(control.question),
        options: control.options,
      })),
    });
  }

  function applyPlan(plan) {
    for (const { control, decision } of plan) {
      const answers = Array.isArray(decision.answer) ? decision.answer : [decision.answer];
      if (control.kind === "select") {
        const option = [...control.elements[0].options].find(
          (item) => engine.normalize(text(item)) === engine.normalize(answers[0]),
        );
        if (option) control.elements[0].value = option.value;
        control.elements[0].dispatchEvent(new Event("change", { bubbles: true }));
      } else if (["radio", "checkbox"].includes(control.kind)) {
        control.elements.forEach((element, index) => {
          if (answers.includes(control.options[index])) element.click();
        });
      } else if (["custom-radio", "custom-checkbox"].includes(control.kind)) {
        control.elements.forEach((element, index) => {
          if (answers.includes(control.options[index])) element.click();
        });
      } else {
        const element = control.elements[0];
        const setter = Object.getOwnPropertyDescriptor(
          element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
          "value",
        )?.set;
        if (setter) setter.call(element, String(answers[0]));
        else element.value = String(answers[0]);
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
  }

  function serializableDecisions(plan) {
    return plan.map(({ decision }) => ({
      ...decision,
      questionKey: engine.normalize(decision.question),
    }));
  }

  function unchangedDecisions(plan) {
    return plan.filter(({ control, decision }) => {
      const expected = (Array.isArray(decision.answer) ? decision.answer : [decision.answer])
        .map(engine.normalize)
        .sort();
      let actual;
      if (control.kind === "select") {
        actual = [text(control.elements[0].selectedOptions[0])];
      } else if (["radio", "checkbox"].includes(control.kind)) {
        actual = control.elements
          .map((element, index) => (element.checked ? control.options[index] : null))
          .filter(Boolean);
      } else if (["custom-radio", "custom-checkbox"].includes(control.kind)) {
        actual = control.elements
          .map((element, index) =>
            element.getAttribute("aria-checked") === "true" ||
            element.querySelector(".prog-the-answer-frame-selected")
              ? control.options[index]
              : null,
          )
          .filter(Boolean);
      } else {
        actual = [control.elements[0].value];
      }
      return actual.map(engine.normalize).sort().join("|") === expected.join("|");
    });
  }

  function selectedAnswer(control) {
    if (control.kind === "select") {
      if (!control.elements[0].value) return null;
      return text(control.elements[0].selectedOptions[0]) || null;
    }
    if (["radio", "checkbox"].includes(control.kind)) {
      const values = control.elements
        .map((element, index) => (element.checked ? control.options[index] : null))
        .filter(Boolean);
      if (!values.length) return null;
      return control.kind === "radio" ? values[0] : values;
    }
    if (["custom-radio", "custom-checkbox"].includes(control.kind)) {
      const values = control.elements
        .map((element, index) =>
          element.getAttribute("aria-checked") === "true" ||
          element.querySelector(".prog-the-answer-frame-selected")
            ? control.options[index]
            : null,
        )
        .filter(Boolean);
      if (!values.length) return null;
      return control.kind === "custom-radio" ? values[0] : values;
    }
    return control.elements[0].value.trim() || null;
  }

  function learnReviewedAnswers(controls, plan) {
    const assisted = new Set(plan.flatMap(({ control }) => control.elements));
    const forms = new Set(controls.map((control) => control.elements[0].closest("form")).filter(Boolean));
    for (const form of forms) {
      form.addEventListener(
        "submit",
        () => {
          const formPlan = plan.filter(
            ({ control }) => control.elements[0].closest("form") === form,
          );
          const confirmed = serializableDecisions(unchangedDecisions(formPlan));
          for (const control of controls) {
            if (control.elements[0].closest("form") !== form) continue;
            if (control.elements.some((element) => assisted.has(element))) continue;
            const answer = selectedAnswer(control);
            if (answer === null) continue;
            confirmed.push({
              question: control.question,
              questionKey: engine.normalize(control.question),
              answer,
              source: `literal:${JSON.stringify(answer)}`,
              confidence: 1,
            });
          }
          if (confirmed.length) chrome.runtime.sendMessage({ type: "LEARN_DECISIONS", decisions: confirmed });
        },
        { once: true, capture: true },
      );
    }
  }

  function findAdvance(plan) {
    const form = plan[0]?.control.elements[0].closest("form");
    const scope = form || document;
    const internalNext = [...document.querySelectorAll(".GridProgressive .prog-control-next")].find(
      (control) => visible(control) && !control.classList.contains("prog-control-disabled"),
    );
    if (internalNext) return { control: internalNext, submit: false, internal: true };
    const controls = [...scope.querySelectorAll(
      "button, input[type='submit'], input[type='button'], input[type='image'], " +
        "a.btn, a[role='button'], .mrNext, [name='_NNext']",
    )].filter(visible);
    const nextPattern = /^(next|continue|proceed|save and continue)( step| page| survey)?$/;
    const submitPattern = /^(submit|finish|complete|done|send)( survey| questionnaire| responses?)?$/;
    let next = null;
    for (const control of controls) {
      const label = engine.normalize(
        text(control) ||
          control.value ||
          control.getAttribute("aria-label") ||
          control.getAttribute("alt") ||
          control.getAttribute("title") ||
          (control.matches(".mrNext, [name='_NNext']") ? "next" : ""),
      );
      if (submitPattern.test(label)) {
        const screeningNext =
          control.id === "submitQuestion" && document.querySelector(".question-title-frontend");
        return { control, submit: !screeningNext };
      }
      if (nextPattern.test(label) && !next) next = control;
    }
    return next ? { control: next, submit: false } : null;
  }

  function progressiveSignature() {
    return [...document.querySelectorAll(".GridProgressive")]
      .map((root) =>
        text(root.querySelector(".prog-the-statement-inner-frame .mrQuestionText")),
      )
      .filter(Boolean)
      .join("|");
  }

  const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

  function hasCaptcha() {
    return Boolean(
      document.querySelector(
        ".g-recaptcha, [class*='captcha' i], [id*='captcha' i], iframe[src*='captcha' i], iframe[src*='recaptcha' i]",
      ),
    );
  }

  function pageProtection() {
    if (hasCaptcha()) return "CAPTCHA or verification challenge detected";
    return null;
  }

  function notify(message, error = false) {
    document.getElementById("honest-survey-assistant-notice")?.remove();
    const notice = document.createElement("div");
    notice.id = "honest-survey-assistant-notice";
    notice.textContent = message;
    Object.assign(notice.style, {
      position: "fixed",
      zIndex: "2147483647",
      right: "16px",
      bottom: "16px",
      maxWidth: "360px",
      padding: "12px 16px",
      borderRadius: "8px",
      color: "white",
      background: error ? "#9f1c1c" : "#195f45",
      font: "14px/1.4 system-ui, sans-serif",
      boxShadow: "0 4px 16px #0004",
    });
    document.documentElement.appendChild(notice);
    setTimeout(() => notice.remove(), 6000);
  }

  async function stop(reason) {
    await chrome.runtime.sendMessage({ type: "STOP_RUN" });
    notify(`Survey Assistant stopped: ${reason}`, true);
  }

  async function runAutonomous(run) {
    const protection = pageProtection();
    if (protection) return stop(protection);
    if (run.pages >= run.maxPages) return stop("page safety limit reached");
    const fishData = await readIISFish();
    if (fishData) {
      if (isIISFishCompletion(fishData)) {
        const result = await chrome.runtime.sendMessage({ type: "COMPLETE_RUN" });
        return notify(`Survey completed. Learned ${result.learned || 0} answers.`);
      }
      const fishPlan = await buildIISFishPlan(fishData, run.minConfidence);
      const fishQuestions = fishData.questions || [];
      const informationOnly =
        fishQuestions.length > 0 && fishQuestions.every((question) => question.type === "info");
      if (!fishPlan.length && !informationOnly) {
        if (lastPerseusError) return stop(`local LLM unavailable: ${lastPerseusError}`);
        return stop("no high-confidence IISFish answers found");
      }
      const updated = await chrome.runtime.sendMessage({
        type: "RECORD_PAGE",
        decisions: serializableDecisions(fishPlan),
      });
      const payload = iisFishPayload(fishData, fishPlan);
      if (fishPlan.length && !payload.some((question) => question.responses.length)) {
        return stop("IISFish answers could not be mapped to response codes");
      }
      const before = `${location.href}|${document.body.innerText.slice(0, 2000)}`;
      bridgeRequest("output", { type: "next", payload }).catch(() => {});
      setTimeout(async () => {
        const after = `${location.href}|${document.body.innerText.slice(0, 2000)}`;
        if (after === before) return stop("IISFish survey did not advance or validation failed");
        const response = await chrome.runtime.sendMessage({ type: "GET_RUN" });
        if (response?.run) runAutonomous(response.run || updated.run);
      }, 1800);
      return;
    }
    const pageControls = scanControls();
    if (window.top !== window && !pageControls.length && !findAdvance([])) return;
    const plan = await buildPlan(run.minConfidence);
    if (!plan.length && pageControls.length) {
      if (lastPerseusError) return stop(`local LLM unavailable: ${lastPerseusError}`);
      return stop("no high-confidence answers found");
    }
    const progressiveBefore = progressiveSignature();
    applyPlan(plan);
    if (plan.some(({ control }) => control.progressive)) {
      await wait(1400);
      if (progressiveSignature() !== progressiveBefore) {
        const response = await chrome.runtime.sendMessage({
          type: "RECORD_DECISIONS",
          decisions: serializableDecisions(plan),
        });
        if (response?.run) return runAutonomous(response.run);
      }
    }
    const action = findAdvance(plan);
    if (action?.internal) {
      const before = progressiveSignature();
      const response = await chrome.runtime.sendMessage({
        type: "RECORD_DECISIONS",
        decisions: serializableDecisions(plan),
      });
      action.control.click();
      await wait(1400);
      if (progressiveSignature() === before) return stop("progressive survey did not advance");
      if (response?.run) return runAutonomous(response.run);
    }
    const updated = await chrome.runtime.sendMessage({
      type: "RECORD_PAGE",
      decisions: serializableDecisions(plan),
    });
    if (!action) return stop("no Next or Submit control found");

    if (action.submit) {
      await chrome.runtime.sendMessage({ type: "AWAIT_COMPLETION" });
      const before = `${location.href}|${document.body.innerText.slice(0, 2000)}`;
      action.control.click();
      setTimeout(async () => {
        const after = `${location.href}|${document.body.innerText.slice(0, 2000)}`;
        if (after !== before) {
          const result = await chrome.runtime.sendMessage({ type: "COMPLETE_RUN" });
          notify(`Survey completed. Learned ${result.learned || updated.run.pending.length} answers.`);
        } else await stop("submission did not complete or validation failed");
      }, 2500);
    } else {
      const before = `${location.href}|${document.body.innerText.slice(0, 2000)}`;
      action.control.click();
      setTimeout(async () => {
        const after = `${location.href}|${document.body.innerText.slice(0, 2000)}`;
        if (after === before) return stop("survey did not advance or validation failed");
        const response = await chrome.runtime.sendMessage({ type: "GET_RUN" });
        if (response?.run) runAutonomous(response.run);
      }, 1200);
    }
  }

  async function runReview() {
    const protection = pageProtection();
    if (protection) {
      return notify(`Survey Assistant stopped: ${protection}`, true);
    }
    const controls = scanControls();
    const plan = await buildPlan();
    if (!plan.length) {
      if (controls.length) {
        learnReviewedAnswers(controls, []);
        return notify("No suggestions found. Answers you enter and submit manually will be learned.");
      }
      return notify("No profile-backed answers found on this page.", true);
    }
    const summary = plan
      .map(({ decision }) => `${decision.question}: ${decision.answer} (${Math.round(decision.confidence * 100)}%)`)
      .join("\n");
    if (!confirm(`Fill these profile-backed answers?\n\n${summary}`)) return;
    applyPlan(plan);
    learnReviewedAnswers(controls, plan);
    notify(`Filled ${plan.length} answers. Review before submitting.`);
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === "PING") sendResponse({ ready: true });
    else if (message.type === "RUN_REVIEW") runReview().then(() => sendResponse({ ok: true }));
    else if (message.type === "RUN_AUTONOMOUS") {
      runAutonomous(message.run).then(() => sendResponse({ ok: true }));
    } else return false;
    return true;
  });

  chrome.runtime.sendMessage({ type: "GET_RUN" }).then((response) => {
    if (response?.completed) notify(`Survey completed. Learned ${response.learned} answers.`);
    else if (response?.run?.mode === "autonomous") setTimeout(() => runAutonomous(response.run), 500);
  });
})();
