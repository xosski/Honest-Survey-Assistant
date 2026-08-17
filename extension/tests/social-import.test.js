"use strict";

const assert = require("node:assert/strict");
const { parseSocialProfile } = require("../social-import.js");

assert.deepEqual(
  parseSocialProfile(JSON.stringify({
    profile: {
      full_name: "Alex Morgan",
      age: 34,
      current_city: { name: "Austin, Texas" },
      work_experiences: [{ position: "Teacher" }],
      industry: "Education",
      interests: [{ name: "Reading" }, { name: "Hiking" }],
    },
  })),
  {
    name: "Alex Morgan",
    age: 34,
    city: "Austin",
    state: "Texas",
    occupation: "Teacher",
    industry: "Education",
    interests: ["Reading", "Hiking"],
  },
);

assert.deepEqual(parseSocialProfile(`
  Full name: Casey Smith
  Current city: Denver
  Job title: Software Developer
  Interests: Cooking, Cycling
  Political views: Example
`), {
  name: "Casey Smith",
  age: null,
  city: "Denver",
  state: "",
  occupation: "Software Developer",
  industry: "",
  interests: ["Cooking", "Cycling"],
});

assert.deepEqual(
  parseSocialProfile(JSON.stringify({ current_city: { name: "Seattle, Washington" } })),
  {
    name: "",
    age: null,
    city: "Seattle",
    state: "Washington",
    occupation: "",
    industry: "",
    interests: [],
  },
);

console.log("Social profile import tests passed");
