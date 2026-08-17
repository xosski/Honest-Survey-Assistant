import importlib.util
import json
from pathlib import Path


MODULE_PATH = Path(__file__).parents[1] / "perseus-survey-bridge.py"
SPEC = importlib.util.spec_from_file_location("perseus_survey_bridge", MODULE_PATH)
BRIDGE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BRIDGE)


class FakeProvider:
    available = True

    def __init__(self, response):
        self.response = response
        self.prompt = None

    def generate(self, prompt, **_kwargs):
        self.prompt = prompt
        return json.dumps(self.response)


def classifier_with(response):
    classifier = BRIDGE.PerseusSurveyClassifier.__new__(BRIDGE.PerseusSurveyClassifier)
    classifier.model = "test-model"
    classifier.provider = FakeProvider(response)
    return classifier


def test_semantic_household_inference_uses_the_whole_narrative():
    classifier = classifier_with(
        {
            "answer": "All of it",
            "confidence": 0.96,
            "evidence_profile_keys": ["narrative"],
            "basis": {"kind": "bounded_household", "domain": "household_role"},
        }
    )

    decision = classifier.classify(
        {
            "question": "How much of your household's grocery shopping do you personally handle?",
            "options": ["All of it", "Some of it", "None of it"],
            "profile": {"narrative": "I am the only occupant of my home."},
            "allowProfileExtrapolation": True,
        }
    )

    assert decision == {
        "answer": "All of it",
        "confidence": 0.96,
        "evidenceProfileKeys": ["narrative"],
        "inferenceKind": "bounded_household",
    }
    assert "I am the only occupant of my home." in classifier.provider.prompt
    assert "allowed_derived_facts" not in classifier.provider.prompt


def test_bounded_inference_is_rejected_when_extrapolation_is_disabled():
    classifier = classifier_with(
        {
            "answer": "All of it",
            "confidence": 0.96,
            "evidence_profile_keys": ["narrative"],
            "basis": {"kind": "bounded_household", "domain": "household_role"},
        }
    )

    assert classifier.classify(
        {
            "question": "Who handles the grocery shopping?",
            "options": ["All of it", "None of it"],
            "profile": {"narrative": "I am the only occupant of my home."},
            "allowProfileExtrapolation": False,
        }
    ) is None


def test_non_household_inference_cannot_use_the_bounded_path():
    classifier = classifier_with(
        {
            "answer": "$100,000 or more",
            "confidence": 0.96,
            "evidence_profile_keys": ["narrative"],
            "basis": {"kind": "bounded_household", "domain": "income"},
        }
    )

    assert classifier.classify(
        {
            "question": "What is your income?",
            "options": ["Under $100,000", "$100,000 or more"],
            "profile": {"narrative": "I run my own company."},
            "allowProfileExtrapolation": True,
        }
    ) is None
