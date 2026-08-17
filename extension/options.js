"use strict";

const form = document.getElementById("profile-form");
const status = document.getElementById("status");
let socialImportPreview = null;

async function load() {
  const { profile = {}, settings = {} } = await chrome.storage.local.get(["profile", "settings"]);
  for (const field of [
    "name",
    "age",
    "city",
    "state",
    "occupation",
    "industry",
    "household_size",
    "dependent_children_under_18",
  ]) {
    form.elements[field].value = profile[field] ?? "";
  }
  form.elements.interests.value = (profile.interests || []).join("\n");
  form.elements.narrative.value = profile.narrative || "";
  form.elements.facts.value = JSON.stringify(profile.facts || {}, null, 2);
  form.elements.minConfidence.value = settings.minConfidence ?? 0.85;
  form.elements.maxPages.value = settings.maxPages ?? 25;
  form.elements.allowTermsAcceptance.checked = settings.allowTermsAcceptance === true;
  form.elements.enablePerseus.checked = settings.enablePerseus === true;
  form.elements.allowProfileExtrapolation.checked = settings.allowProfileExtrapolation === true;
  form.elements.perseusEndpoint.value =
    settings.perseusEndpoint || "http://127.0.0.1:8765/v1/survey-answer";
  form.elements.perseusModel.value = settings.perseusModel || "llama3.3";
  form.elements.socialProfileUrl.value = settings.socialProfileUrl || "";
}

document.getElementById("preview-social").addEventListener("click", async () => {
  const file = form.elements.socialProfileFile.files[0];
  if (!file) {
    status.textContent = "Choose a Facebook/social profile export file first.";
    return;
  }
  try {
    socialImportPreview = SurveySocialImport.parseSocialProfile(await file.text());
    const found = Object.values(socialImportPreview).some((value) =>
      Array.isArray(value) ? value.length : value !== null && value !== "",
    );
    if (!found) throw new Error("No supported explicit profile fields were found in this file.");
    form.elements.socialImportPreview.value = JSON.stringify(socialImportPreview, null, 2);
    document.getElementById("apply-social").disabled = false;
    status.textContent = "Review the imported information before applying it.";
  } catch (error) {
    socialImportPreview = null;
    form.elements.socialImportPreview.value = "";
    document.getElementById("apply-social").disabled = true;
    status.textContent = error.message;
  }
});

document.getElementById("apply-social").addEventListener("click", () => {
  if (!socialImportPreview) return;
  for (const field of ["name", "age", "city", "state", "occupation", "industry"]) {
    const value = socialImportPreview[field];
    if (value !== null && value !== "") form.elements[field].value = value;
  }
  const interests = new Set([
    ...form.elements.interests.value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean),
    ...socialImportPreview.interests,
  ]);
  form.elements.interests.value = [...interests].join("\n");
  status.textContent = "Imported information applied. Review it, then click Save locally.";
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const facts = JSON.parse(form.elements.facts.value || "{}");
    if (!facts || Array.isArray(facts) || typeof facts !== "object") throw new Error("Custom facts must be a JSON object.");
    const profile = {
      name: form.elements.name.value.trim(),
      age: form.elements.age.value ? Number(form.elements.age.value) : null,
      city: form.elements.city.value.trim(),
      state: form.elements.state.value.trim(),
      occupation: form.elements.occupation.value.trim(),
      industry: form.elements.industry.value.trim(),
      household_size: form.elements.household_size.value ? Number(form.elements.household_size.value) : null,
      dependent_children_under_18: form.elements.dependent_children_under_18.value
        ? Number(form.elements.dependent_children_under_18.value)
        : null,
      interests: form.elements.interests.value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean),
      narrative: form.elements.narrative.value.trim(),
      facts,
    };
    const settings = {
      minConfidence: Number(form.elements.minConfidence.value),
      maxPages: Number(form.elements.maxPages.value),
      allowTermsAcceptance: form.elements.allowTermsAcceptance.checked,
      enablePerseus: form.elements.enablePerseus.checked,
      allowProfileExtrapolation: form.elements.allowProfileExtrapolation.checked,
      perseusEndpoint: form.elements.perseusEndpoint.value.trim(),
      perseusModel: form.elements.perseusModel.value.trim(),
      socialProfileUrl: form.elements.socialProfileUrl.value.trim(),
    };
    await chrome.storage.local.set({ profile, settings });
    status.textContent = "Saved. Profile and memory remain on this browser.";
  } catch (error) {
    status.textContent = error.message;
  }
});

document.getElementById("clear-memory").addEventListener("click", async () => {
  if (!confirm("Delete all learned survey mappings and unresolved-question history?")) return;
  await chrome.storage.local.set({ memory: {}, unresolved: {} });
  status.textContent = "Learned memory and unresolved-question history cleared.";
});

load();
