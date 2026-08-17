(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.SurveyAssistantEngine = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const FIELD_PATTERNS = {
    name: [/\b(full|your|respondent) name\b/, /^name$/],
    age: [/^age$/, /\byour age\b/, /how old are you/],
    city: [/\b(city|town)\b/],
    state: [/^(your )?state$/, /\b(state|province) of residence\b/, /state province region/],
    occupation: [/\b(occupation|job title|profession|employment role)\b/],
    industry: [/\b(industry|employment sector|business sector)\b/],
    household_size: [
      /\bhousehold size\b/,
      /how many (people|persons).*household/,
      /number of (people|persons).*household/,
    ],
    dependent_children_under_18: [
      /\b(children|kids).*(under (the )?(age of )?18|younger than 18).*household/,
      /\b(minor children|dependents under (the )?(age of )?18)\b/,
    ],
    interests: [/\b(interests|hobbies|activities you enjoy)\b/],
  };

  const TERMS_CONTEXT =
    /\b(terms(?: and conditions)?|conditions of (?:use|participation)|privacy (?:policy|notice)|survey consent|participation consent|consent to (?:take part|participate))\b/;
  const AGREEMENT_ACTION = /\b(agree|accept|consent|acknowledge)\b|\bread and (?:understand|agree|accept)\b/;
  const OPTIONAL_CONTACT =
    /\b(marketing|newsletter|promotional|special offers?|future research|recontact|contact me|email me|text me|call me|third part(?:y|ies)|sell my|share my data)\b/;
  const NEGATIVE_AGREEMENT = /\b(do not|don t|not agree|disagree|decline|reject|opt out)\b/;
  const UNKNOWN_FALLBACK =
    /^(don t know|do not know|not sure|unsure|prefer not to answer|decline to answer|cannot answer)$/;
  const NONE_FALLBACK = /^(none|none of these|none of the above|none apply)$/;

  function normalize(text) {
    return String(text || "").toLocaleLowerCase().match(/[a-z0-9]+/g)?.join(" ") || "";
  }

  function similarity(left, right) {
    left = normalize(left);
    right = normalize(right);
    if (left === right) return 1;
    if (!left || !right) return 0;
    const previous = Array(right.length + 1).fill(0);
    for (let row = 1; row <= left.length; row += 1) {
      const current = [0];
      for (let column = 1; column <= right.length; column += 1) {
        current[column] =
          left[row - 1] === right[column - 1]
            ? previous[column - 1] + 1
            : Math.max(current[column - 1], previous[column]);
      }
      previous.splice(0, previous.length, ...current);
    }
    return (2 * previous[right.length]) / (left.length + right.length);
  }

  function matchOne(answer, options) {
    const target = normalize(answer);
    return options.find((option) => normalize(option) === target) || null;
  }

  function fallbackOption(options, hasKnownAnswer) {
    const pattern = hasKnownAnswer ? NONE_FALLBACK : UNKNOWN_FALLBACK;
    return (options || []).find((option) => pattern.test(normalize(option))) || null;
  }

  function deriveOption(answer, options, source, questionKey) {
    const numericFields = [
      "profile.age",
      "profile.household_size",
      "profile.dependent_children_under_18",
    ];
    if (!numericFields.some((field) => source.endsWith(field))) return null;
    const value = Number(answer);
    if (!Number.isFinite(value)) return null;

    if (
      source.endsWith("profile.dependent_children_under_18") &&
      /\b(any|are there|do you have|does your household have)\b/.test(questionKey)
    ) {
      const binary = matchOne(value > 0 ? "yes" : "no", options);
      if (binary) return binary;
    }

    for (const option of options) {
      const label = String(option).toLocaleLowerCase().trim();
      const range = label.match(
        /(\d+(?:\.\d+)?)\s*(?:-|–|—|to|through)\s*(\d+(?:\.\d+)?)/,
      );
      if (range && Number(range[1]) <= value && value <= Number(range[2])) return option;
      const number = label.match(/\d+(?:\.\d+)?/);
      if (!number) continue;
      const boundary = Number(number[0]);
      if (/\b(under|less than|below)\b/.test(label) && value < boundary) return option;
      if (/\b(or younger|or less)\b/.test(label) && value <= boundary) return option;
      if ((label.includes("+") || /\b(or older|or more|at least)\b/.test(label)) && value >= boundary) {
        return option;
      }
      if (/\b(over|more than|above)\b/.test(label) && value > boundary) return option;
    }
    return null;
  }

  function deriveIndustry(occupation) {
    const occupationKey = normalize(occupation);
    const mappings = [
      [/(teacher|professor|educator|school|university|college)/, "Education"],
      [/(software|programmer|web developer|app developer|information technology|\bit\b)/, "Computer/Software"],
      [/(doctor|physician|nurse|pharmac|healthcare|medical)/, "Healthcare/Pharmaceuticals"],
      [/(advertis|public relations|\bpr\b)/, "Advertising/Public Relations"],
      [/(market research|marketing)/, "Marketing/Market Research"],
      [/(real estate|realtor)/, "Real Estate"],
      [/(restaurant|chef|cook|server|waiter|waitress)/, "Restaurants"],
      [/(construction|carpenter|electrician|plumber)/, "Construction"],
      [/(insurance)/, "Insurance"],
      [/(farmer|farming|agriculture)/, "Agriculture"],
      [/(shipping|logistics|truck driver|transportation)/, "Transportation/Shipping"],
      [/(government|politic|civil servant|public service)/, "Government/Politics"],
      [/(sales|salesperson|sales representative)/, "Sales/Sales Promotion"],
    ];
    const mapping = mappings.find(([pattern]) => pattern.test(occupationKey));
    return mapping ? mapping[1] : null;
  }

  function deriveIndustryOption(occupation, options) {
    const industry = deriveIndustry(occupation);
    return industry ? matchOne(industry, options) : null;
  }

  function currentValue(profile, source) {
    if (source.startsWith("literal:")) {
      try {
        return JSON.parse(source.slice("literal:".length));
      } catch (_error) {
        return null;
      }
    }
    if (source.startsWith("profile.")) {
      const field = source.slice("profile.".length);
      return Object.hasOwn(profile, field) ? profile[field] : null;
    }
    if (source.startsWith("fact:")) {
      const factKey = source.slice("fact:".length);
      const entry = Object.entries(profile.facts || {}).find(
        ([question, answer]) => normalize(question) === factKey && String(answer).trim(),
      );
      return entry ? String(entry[1]) : null;
    }
    return null;
  }

  function learnedAnswer(questionKey, profile, memory) {
    const entries = Object.values(memory || {});
    let best = null;
    for (const entry of entries) {
      const score = similarity(questionKey, entry.questionKey);
      if (!best || score > best.score) best = { entry, score };
    }
    if (!best || best.score < 0.9) return null;
    const answer = currentValue(profile, best.entry.source);
    if (answer === null || answer === "" || (Array.isArray(answer) && !answer.length)) return null;
    const reliability = Math.min(1, 0.99 + Math.max(0, best.entry.completions - 1) * 0.005);
    return {
      answer,
      source: `memory → ${best.entry.source}`,
      confidence: (0.5 + best.score * 0.5) * reliability,
    };
  }

  function termsAnswer(question, options, settings) {
    if (settings?.allowTermsAcceptance !== true) return null;
    const questionKey = normalize(question);
    const combined = normalize([question, ...(options || [])].join(" "));
    const affirmative = (options || []).find((option) => {
      const label = normalize(option);
      return (
        !NEGATIVE_AGREEMENT.test(label) &&
        (/^(yes|agree|accept|consent|acknowledge)$/.test(label) ||
          /^(yes )?i (agree|accept|consent|acknowledge)\b/.test(label))
      );
    });
    if (
      !TERMS_CONTEXT.test(combined) ||
      (!AGREEMENT_ACTION.test(combined) && !affirmative) ||
      OPTIONAL_CONTACT.test(combined) ||
      NEGATIVE_AGREEMENT.test(questionKey)
    ) {
      return null;
    }

    if (affirmative) return affirmative;

    if (options?.length === 1) {
      const label = normalize(options[0]);
      if (!NEGATIVE_AGREEMENT.test(label) && TERMS_CONTEXT.test(label) && AGREEMENT_ACTION.test(label)) {
        return options[0];
      }
    }
    return null;
  }

  function answerQuestion(question, options, profile, memory, settings = {}) {
    const questionKey = normalize(question);
    if (!questionKey || /\b(captcha|verification code|one time code|password)\b/.test(questionKey)) {
      return null;
    }

    const acceptedTerms = termsAnswer(question, options, settings);
    let result = acceptedTerms
      ? {
          answer: acceptedTerms,
          source: "settings.allowTermsAcceptance",
          confidence: 1,
        }
      : null;
    const facts = Object.entries(profile.facts || {})
      .filter(([, value]) => String(value).trim())
      .map(([key, value]) => ({ key: normalize(key), value: String(value) }));
    const exactFact = facts.find((fact) => fact.key === questionKey);
    if (exactFact) {
      result = { answer: exactFact.value, source: `fact:${exactFact.key}`, confidence: 1 };
    } else {
      const closestFact = facts
        .map((fact) => ({ ...fact, score: similarity(questionKey, fact.key) }))
        .sort((left, right) => right.score - left.score)[0];
      if (closestFact && closestFact.score >= 0.9) {
        result = {
          answer: closestFact.value,
          source: `fact:${closestFact.key}`,
          confidence: closestFact.score,
        };
      }
    }

    if (!result) {
      for (const [field, patterns] of Object.entries(FIELD_PATTERNS)) {
        if (!patterns.some((pattern) => pattern.test(questionKey))) continue;
        const value = profile[field];
        if (value !== null && value !== "" && (!Array.isArray(value) || value.length)) {
          result = { answer: value, source: `profile.${field}`, confidence: 0.98 };
        }
        break;
      }
    }
    if (!result && /\b(industry|employment sector|business sector)\b/.test(questionKey)) {
      const derivedIndustry = deriveIndustry(profile.occupation);
      if (derivedIndustry) {
        result = {
          answer: derivedIndustry,
          source: "profile.occupation",
          confidence: 0.96,
        };
      }
    }
    if (!result) result = learnedAnswer(questionKey, profile, memory);
    if (!result) {
      const fallback = fallbackOption(options, false);
      return fallback
        ? {
            question,
            answer: fallback,
            source: "fallback.insufficient-information",
            confidence: 1,
          }
        : null;
    }

    if (Array.isArray(result.answer)) {
      const matched = options?.length
        ? result.answer.map((answer) => matchOne(answer, options)).filter(Boolean)
        : result.answer;
      if (!matched.length) {
        const fallback = fallbackOption(options, true);
        if (!fallback) return null;
        result.answer = fallback;
        result.confidence = Math.min(result.confidence, 0.97);
      } else {
        result.answer = matched;
      }
    } else if (options?.length) {
      const directMatch = matchOne(String(result.answer), options);
      const matched =
        directMatch || deriveOption(String(result.answer), options, result.source, questionKey);
      const fallback = matched || fallbackOption(options, true);
      if (!fallback) return null;
      if (!directMatch) result.confidence = Math.min(result.confidence, 0.97);
      result.answer = fallback;
    } else {
      result.answer = String(result.answer);
    }
    return { question, ...result };
  }

  return {
    answerQuestion,
    currentValue,
    deriveIndustryOption,
    deriveOption,
    fallbackOption,
    normalize,
    similarity,
    termsAnswer,
  };
});
