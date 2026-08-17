from survey_assistant.engine import AnswerDecision, AnswerEngine
from survey_assistant.memory import MemoryStore
from survey_assistant.profile import UserProfile


def test_answers_standard_profile_fields():
    engine = AnswerEngine(UserProfile(age=34, city="Austin"))

    assert engine.answer("What is your age?").answer == "34"
    assert engine.answer("City of residence").answer == "Austin"


def test_matches_an_answer_to_available_options():
    engine = AnswerEngine(UserProfile(state="Texas"))

    decision = engine.answer("State", ["California", "Texas", "Washington"])

    assert decision is not None
    assert decision.answer == "Texas"


def test_skips_missing_or_unmatched_answers():
    engine = AnswerEngine(UserProfile(age=34))

    assert engine.answer("What is your income?") is None
    assert engine.answer("What is your age?", ["18", "19", "20"]) is None


def test_uses_custom_facts_and_interests():
    profile = UserProfile(
        interests=["Reading", "Hiking"],
        facts={"Do you own a pet?": "Yes"},
    )
    engine = AnswerEngine(profile)

    assert engine.answer("Do you own a pet?", ["Yes", "No"]).answer == "Yes"
    assert engine.answer("Select your hobbies", ["Reading", "Gaming"]).answer == [
        "Reading"
    ]


def test_assigns_confidence_based_on_the_answer_source():
    engine = AnswerEngine(
        UserProfile(age=34, facts={"Preferred contact method": "Email"})
    )

    assert engine.answer("What is your age?").confidence == 0.98
    assert engine.answer("Preferred contact method").confidence == 1.0


def test_answers_guardian_children_question_including_zero():
    question = (
        "How many children under the age of 18 are living in your household? "
        "Please reference only the children for which you are the parent or guardian."
    )
    engine = AnswerEngine(UserProfile(dependent_children_under_18=0))

    decision = engine.answer(question, ["0", "1", "2", "3 or more"])

    assert decision is not None
    assert decision.answer == "0"
    assert decision.confidence == 0.98


def test_derives_numeric_ranges_and_binary_child_answers():
    profile = UserProfile(age=34, household_size=3, dependent_children_under_18=0)
    engine = AnswerEngine(profile)

    age = engine.answer("What is your age?", ["18-24", "25-44", "45-64", "65+"])
    household = engine.answer("Household size", ["1", "2", "3-4", "5 or more"])
    children = engine.answer(
        "Are there any children under 18 living in your household?", ["Yes", "No"]
    )

    assert age.answer == "25-44"
    assert household.answer == "3-4"
    assert children.answer == "No"
    assert age.confidence == 0.97


def test_learns_a_question_mapping_and_uses_the_current_profile_value(tmp_path):
    memory_path = tmp_path / "memory.sqlite3"
    original = AnswerDecision(
        question="Where do you currently reside?",
        answer="Austin",
        source="profile.city",
        confidence=0.98,
    )
    with MemoryStore(memory_path) as memory:
        memory.remember([original])

    with MemoryStore(memory_path) as memory:
        decision = AnswerEngine(UserProfile(city="Dallas"), memory).answer(
            "Where do you currently reside now?"
        )

    assert decision is not None
    assert decision.answer == "Dallas"
    assert decision.source == "memory → profile.city"
    assert decision.confidence >= 0.95


def test_memory_does_not_reuse_a_removed_custom_fact(tmp_path):
    memory_path = tmp_path / "memory.sqlite3"
    profile = UserProfile(facts={"Preferred beverage": "Tea"})
    decision = AnswerEngine(profile).answer("Preferred beverage")
    with MemoryStore(memory_path) as memory:
        memory.remember([decision])
        recalled = AnswerEngine(UserProfile(), memory).answer("Preferred beverage")

    assert recalled is None


def test_uses_llm_after_a_known_value_cannot_map_to_choices():
    expected = AnswerDecision(
        question="Which sector best describes your work?",
        answer="Education",
        source="local-llm:profile.occupation",
        confidence=0.9,
    )

    class FakeLLM:
        def answer(self, question, choices):
            assert choices == ["Education", "Healthcare"]
            return expected

    decision = AnswerEngine(UserProfile(occupation="Teacher"), llm=FakeLLM()).answer(
        "Which sector best describes your work?", ["Education", "Healthcare"]
    )

    assert decision == expected


def test_unknown_uses_only_a_literal_safe_nonanswer():
    engine = AnswerEngine(UserProfile())

    decision = engine.answer(
        "What is your income?", ["Under $50,000", "Prefer not to answer", "Other"]
    )

    assert decision.answer == "Prefer not to answer"
    assert decision.source == "safe-fallback"
    assert engine.answer("What is your income?", ["Other", "None of the above"]) is None


def test_learned_llm_alias_uses_the_current_profile_value(tmp_path):
    memory_path = tmp_path / "memory.sqlite3"
    learned = AnswerDecision(
        question="Which age group describes you?",
        answer="25-44",
        source="local-llm:profile.age",
        confidence=0.9,
    )
    with MemoryStore(memory_path) as memory:
        memory.remember([learned])
        decision = AnswerEngine(UserProfile(age=52), memory).answer(
            "Which age group best describes you?", ["25-44", "45-64"]
        )

    assert decision.answer == "45-64"
    assert decision.source == "memory → local-llm:profile.age"
