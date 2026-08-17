import json

from survey_assistant.local_llm import LocalLLMResolver
from survey_assistant.profile import UserProfile


class FakeModel:
    def __init__(self, result):
        self.result = result

    def create_chat_completion(self, **_kwargs):
        return {
            "choices": [{"message": {"content": json.dumps(self.result)}}]
        }


def resolver_with(result):
    resolver = LocalLLMResolver.__new__(LocalLLMResolver)
    resolver.profile = UserProfile(age=34)
    resolver.min_confidence = 0.75
    resolver.model = FakeModel(result)
    return resolver


def test_accepts_a_literal_choice_grounded_in_a_real_profile_key():
    resolver = resolver_with(
        {"answer": "25-44", "confidence": 0.95, "sources": ["profile.age"]}
    )

    decision = resolver.answer("Select your age range", ["18-24", "25-44", "45+"])

    assert decision.answer == "25-44"
    assert decision.confidence == 0.9
    assert decision.source == "local-llm:profile.age"


def test_rejects_invented_sources_and_nonliteral_options():
    invented = resolver_with(
        {"answer": "$100,000+", "confidence": 0.95, "sources": ["profile.income"]}
    )
    nonliteral = resolver_with(
        {"answer": "About 34", "confidence": 0.95, "sources": ["profile.age"]}
    )

    assert invented.answer("Income", ["$100,000+"]) is None
    assert nonliteral.answer("Age", ["34"]) is None


def test_rejects_low_confidence_output():
    resolver = resolver_with(
        {"answer": "25-44", "confidence": 0.5, "sources": ["profile.age"]}
    )

    assert resolver.answer("Select your age range", ["25-44"]) is None
