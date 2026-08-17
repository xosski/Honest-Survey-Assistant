(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.SurveySocialImport = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const emptyProfile = () => ({
    name: "",
    age: null,
    city: "",
    state: "",
    occupation: "",
    industry: "",
    interests: [],
  });

  const normalizeKey = (key) =>
    String(key || "")
      .replace(/([a-z])([A-Z])/g, "$1_$2")
      .toLocaleLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "");

  function scalar(value) {
    if (typeof value === "string" || typeof value === "number") return String(value).trim();
    if (!value || typeof value !== "object" || Array.isArray(value)) return "";
    for (const key of ["full_name", "name", "title", "value"]) {
      if (typeof value[key] === "string" && value[key].trim()) return value[key].trim();
    }
    return "";
  }

  function list(value) {
    const values = Array.isArray(value) ? value : [value];
    return values.map(scalar).filter(Boolean);
  }

  function assignLocation(profile, value) {
    const location = scalar(value);
    if (!location) return;
    const [city, state] = location.split(",").map((part) => part.trim());
    if (!profile.city) profile.city = city;
    if (!profile.state && state) profile.state = state;
  }

  function parseObject(data) {
    const profile = emptyProfile();

    function visit(value, path = []) {
      if (!value || typeof value !== "object") return;
      if (Array.isArray(value)) {
        value.forEach((item) => visit(item, path));
        return;
      }
      for (const [rawKey, child] of Object.entries(value)) {
        const key = normalizeKey(rawKey);
        const parent = path[path.length - 1] || "";
        const profileParent = ["profile", "profile_v2", "profile_information"].includes(parent);
        if (key === "full_name" || (key === "name" && (path.length === 0 || profileParent))) {
          if (!profile.name) profile.name = scalar(child);
        } else if (["current_city", "city_of_residence", "current_location"].includes(key)) {
          assignLocation(profile, child);
        } else if (key === "city" && !profile.city) {
          profile.city = scalar(child);
        } else if (["state", "state_province", "province"].includes(key) && !profile.state) {
          profile.state = scalar(child);
        } else if (["occupation", "job_title", "current_position"].includes(key)) {
          if (!profile.occupation) profile.occupation = scalar(child);
        } else if (key === "position" && path.some((part) => /work|employment/.test(part))) {
          if (!profile.occupation) profile.occupation = scalar(child);
        } else if (["industry", "employment_sector", "business_sector"].includes(key)) {
          if (!profile.industry) profile.industry = scalar(child);
        } else if (["interests", "hobbies", "activities"].includes(key)) {
          profile.interests.push(...list(child));
        } else if (key === "age" && profile.age === null) {
          const age = Number(scalar(child));
          if (Number.isInteger(age) && age >= 0 && age <= 130) profile.age = age;
        }
        visit(child, [...path, key || parent]);
      }
    }

    visit(data);
    profile.interests = [...new Set(profile.interests)];
    return profile;
  }

  function parseLabeledText(content) {
    const profile = emptyProfile();
    const plain = String(content || "")
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, "\n")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&");
    const labels = {
      name: "name",
      "full name": "name",
      age: "age",
      city: "city",
      "current city": "city",
      state: "state",
      province: "state",
      occupation: "occupation",
      "job title": "occupation",
      industry: "industry",
      interests: "interests",
      hobbies: "interests",
    };
    for (const line of plain.split(/\r?\n/)) {
      const match = line.trim().match(/^([a-z ]{2,30})\s*[:\-]\s*(.+)$/i);
      if (!match) continue;
      const field = labels[match[1].trim().toLocaleLowerCase()];
      if (!field) continue;
      if (field === "age") {
        const age = Number(match[2].trim());
        if (Number.isInteger(age) && age >= 0 && age <= 130) profile.age = age;
      } else if (field === "interests") {
        profile.interests.push(...match[2].split(/[,;]/).map((item) => item.trim()).filter(Boolean));
      } else if (!profile[field]) {
        profile[field] = match[2].trim();
      }
    }
    profile.interests = [...new Set(profile.interests)];
    return profile;
  }

  function parseSocialProfile(content) {
    try {
      const data = JSON.parse(String(content || ""));
      if (data && typeof data === "object") return parseObject(data);
    } catch (_error) {
      // Facebook also provides HTML exports; parse their visible labeled text instead.
    }
    return parseLabeledText(content);
  }

  return { parseSocialProfile };
});
