"use strict";

const assert = require("node:assert/strict");
const { answerQuestion, normalize, similarity } = require("../engine.js");

const profile = {
  name: "Alex Morgan",
  age: 34,
  city: "Dallas",
  state: "Texas",
  occupation: "Teacher",
  industry: "",
  household_size: 3,
  dependent_children_under_18: 0,
  interests: ["Reading", "Hiking"],
  facts: { "Do you own a pet?": "Yes" },
};

assert.equal(answerQuestion("What is your age?", [], profile, {}).answer, "34");
assert.equal(answerQuestion("Do you own a pet?", ["Yes", "No"], profile, {}).answer, "Yes");
assert.deepEqual(
  answerQuestion("Choose your interests", ["Reading", "Gaming"], profile, {}).answer,
  ["Reading"],
);
assert.equal(answerQuestion("Annual income", [], profile, {}), null);
assert.equal(
  answerQuestion("Annual income", ["Under $25,000", "Over $25,000", "Prefer not to answer"], profile, {}).answer,
  "Prefer not to answer",
);
assert.equal(answerQuestion("What is your age?", ["18", "19", "20"], profile, {}), null);
assert.equal(
  answerQuestion(
    "How many children under the age of 18 are living in your household? Please reference only the children for which you are the parent or guardian.",
    ["0", "1", "2", "3 or more"],
    profile,
    {},
  ).answer,
  "0",
);
assert.equal(
  answerQuestion("What is your age?", ["18-24", "25-44", "45-64", "65+"], profile, {}).answer,
  "25-44",
);
assert.equal(answerQuestion("Household size", ["1", "2", "3-4", "5+"], profile, {}).answer, "3-4");
assert.equal(
  answerQuestion("Are there any children under 18 living in your household?", ["Yes", "No"], profile, {}).answer,
  "No",
);
assert.equal(
  answerQuestion(
    "In which industry do you work?",
    ["Financial Services", "Education", "Computer/Software", "None of the above"],
    profile,
    {},
  ).answer,
  "Education",
);
assert.equal(
  answerQuestion(
    "In which industry do you work?",
    ["Financial Services", "Healthcare", "None of these"],
    profile,
    {},
  ).answer,
  "None of these",
);
assert.equal(
  answerQuestion("Annual income", ["Under $25,000", "Over $25,000", "None of these"], profile, {}),
  null,
);
assert.equal(
  answerQuestion(
    "Employment sector",
    ["Education", "Healthcare/Pharmaceuticals"],
    { ...profile, occupation: "", industry: "Healthcare/Pharmaceuticals" },
    {},
  ).answer,
  "Healthcare/Pharmaceuticals",
);
assert.equal(
  answerQuestion("Do you agree to the Terms and Conditions?", ["Yes", "No"], profile, {}),
  null,
);
assert.equal(
  answerQuestion(
    "Do you agree to the Terms and Conditions?",
    ["Yes", "No"],
    profile,
    {},
    { allowTermsAcceptance: true },
  ).answer,
  "Yes",
);
assert.equal(
  answerQuestion(
    "Terms and Conditions",
    ["Yes", "No"],
    profile,
    {},
    { allowTermsAcceptance: true },
  ).answer,
  "Yes",
);
assert.equal(
  answerQuestion(
    "I have read and agree to the privacy policy",
    ["I have read and agree to the privacy policy"],
    profile,
    {},
    { allowTermsAcceptance: true },
  ).answer,
  "I have read and agree to the privacy policy",
);
assert.equal(
  answerQuestion(
    "I agree to receive marketing emails and special offers",
    ["I agree to receive marketing emails and special offers"],
    profile,
    {},
    { allowTermsAcceptance: true },
  ),
  null,
);
assert.equal(
  answerQuestion(
    "Participation consent",
    ["I do not agree", "I agree"],
    profile,
    {},
    { allowTermsAcceptance: true },
  ).answer,
  "I agree",
);

const memory = {
  "where-do-you-reside": {
    questionKey: normalize("Where do you currently reside?"),
    source: "profile.city",
    completions: 1,
  },
};
const learned = answerQuestion("Where do you currently reside now?", [], profile, memory);
assert.equal(learned.answer, "Dallas");
assert.ok(learned.confidence >= 0.95);
const confirmedMemory = {
  employment: {
    questionKey: normalize("What is your employment status?"),
    source: 'literal:"Self-employed"',
    completions: 1,
  },
};
assert.equal(
  answerQuestion("What is your employment status?", ["Employed", "Self-employed"], profile, confirmedMemory)
    .answer,
  "Self-employed",
);
assert.ok(similarity("same words", "same words") === 1);

console.log("Extension engine tests passed");
