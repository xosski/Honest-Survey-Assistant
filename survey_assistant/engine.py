from __future__ import annotations

from dataclasses import dataclass
from difflib import SequenceMatcher
import re
from typing import Iterable, Optional

from .memory import MemoryStore
from .profile import UserProfile


def normalize(text: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", text.casefold()))


@dataclass(frozen=True)
class AnswerDecision:
    question: str
    answer: str | list[str]
    source: str
    confidence: float


class AnswerEngine:
    """Answers only when a survey question maps to an explicit profile fact."""

    FIELD_PATTERNS = {
        "name": (r"\b(full|your|respondent) name\b", r"^name$"),
        "age": (r"^age$", r"\byour age\b", r"how old are you"),
        "birth_year": (r"\b(year of birth|birth year)\b",),
        "gender": (r"\b(gender|gender identity)\b",),
        "marital_status": (r"\b(marital|relationship) status\b",),
        "city": (r"\b(city|town)\b",),
        "state": (r"\b(state|province|region)\b",),
        "zip_code": (r"\b(zip|postal) code\b",),
        "country": (r"\bcountry\b",),
        "occupation": (r"\b(occupation|job title|profession|employment role)\b",),
        "employment_status": (r"\bemployment status\b",),
        "industry": (r"\b(industry|employment sector|business sector)\b",),
        "years_employed": (r"\b(years|how long).*(employed|worked|job)\b",),
        "household_size": (
            r"\bhousehold size\b",
            r"how many (people|persons).*household",
            r"number of (people|persons).*household",
        ),
        "dependent_children_under_18": (
            r"\b(children|kids).*(under (the )?(age of )?18|younger than 18).*household",
            r"\b(minor children|dependents under (the )?(age of )?18)\b",
        ),
        "housing_status": (r"\b(housing|home ownership|housing tenure)\b",),
        "phone_brand": (r"\b(phone|smartphone).*(brand|manufacturer|make)\b",),
        "phone_os": (r"\b(phone|mobile).*(operating system|os)\b",),
        "computer_os": (r"\b(computer|desktop|laptop).*(operating system|os)\b",),
        "internet_provider": (r"\b(internet|broadband).*(provider|company)\b",),
        "owns_vehicle": (r"\b(own|have).*(vehicle|car|automobile)\b",),
        "vehicle_make": (r"\b(vehicle|car).*(make|manufacturer|brand)\b",),
        "vehicle_model": (r"\b(vehicle|car).*model\b",),
        "vehicle_year": (r"\b(vehicle|car).*(year|model year)\b",),
        "gaming_platforms": (r"\b(gaming|game).*(platform|console|system)\b",),
        "streaming_services": (r"\bstreaming (service|platform)\b",),
        "interests": (r"\b(interests|hobbies|activities you enjoy)\b",),
    }

    def __init__(
        self, profile: UserProfile, memory: Optional[MemoryStore] = None, llm=None
    ):
        self.profile = profile
        self.memory = memory
        self.llm = llm

    def answer(
        self, question: str, options: Optional[Iterable[str]] = None
    ) -> Optional[AnswerDecision]:
        question_key = normalize(question)
        if not question_key:
            return None

        custom = self._custom_fact(question_key)
        if custom is not None:
            answer, confidence, source = custom
        else:
            answer = None
            source = ""
            confidence = 0.0
            for field_name, patterns in self.FIELD_PATTERNS.items():
                if any(re.search(pattern, question_key) for pattern in patterns):
                    value = getattr(self.profile, field_name)
                    if value not in (None, "", []):
                        answer = value
                        source = f"profile.{field_name}"
                        confidence = 0.98
                    break

            if answer is None and self.memory is not None:
                learned = self.memory.find(question_key)
                if learned is not None:
                    answer = self._current_value(learned.source, learned.previous_answer)
                    if answer not in (None, "", []):
                        source = f"memory → {learned.source}"
                        confidence = learned.confidence

        choices = list(options) if options else []
        if answer is None:
            return self._llm_or_fallback(question, choices)

        if isinstance(answer, list):
            matched = self._match_many(answer, choices) if choices else answer
            if not matched:
                return self._llm_or_fallback(question, choices)
            return (
                AnswerDecision(question, matched, source, confidence) if matched else None
            )

        text_answer = str(answer)
        if choices:
            matched_option = self._match_one(text_answer, choices)
            if matched_option is None:
                matched_option = self._derive_option(
                    text_answer, choices, source, question_key
                )
                if matched_option is not None:
                    confidence = min(confidence, 0.97)
            if matched_option is None:
                return self._llm_or_fallback(question, choices)
            text_answer = matched_option
        return AnswerDecision(question, text_answer, source, confidence)

    def _llm_or_fallback(
        self, question: str, choices: list[str]
    ) -> Optional[AnswerDecision]:
        if self.llm is not None:
            decision = self.llm.answer(question, choices or None)
            if decision is not None:
                return decision
        fallback = self.choose_safe_fallback(choices)
        if fallback is None:
            return None
        return AnswerDecision(question, fallback, "safe-fallback", 1.0)

    @staticmethod
    def choose_safe_fallback(options: Iterable[str]) -> Optional[str]:
        preferred = (
            "prefer not to answer",
            "prefer not to say",
            "decline to answer",
            "unknown",
            "not applicable",
            "n/a",
        )
        normalized = {option.strip().casefold(): option for option in options}
        return next((normalized[target] for target in preferred if target in normalized), None)

    def _custom_fact(self, question_key: str) -> Optional[tuple[str, float, str]]:
        exact = {
            normalize(key): str(value)
            for key, value in self.profile.facts.items()
            if str(value).strip()
        }
        if question_key in exact:
            return exact[question_key], 1.0, f"fact:{question_key}"

        candidates = [
            (SequenceMatcher(None, question_key, key).ratio(), key, value)
            for key, value in exact.items()
        ]
        if candidates:
            score, source_key, value = max(candidates, key=lambda item: item[0])
            if score >= 0.9:
                return value, score, f"fact:{source_key}"
        return None

    def _current_value(self, source: str, previous_answer: str | list[str]):
        if source.startswith("local-llm:"):
            evidence_sources = source.removeprefix("local-llm:").split(",")
            if len(evidence_sources) == 1:
                return self._current_value(evidence_sources[0], previous_answer)
            return None
        if source.startswith("profile."):
            field_name = source.removeprefix("profile.")
            if field_name in self.profile.__dataclass_fields__:
                return getattr(self.profile, field_name)
            return None
        if source.startswith("fact:"):
            fact_key = source.removeprefix("fact:")
            for question, answer in self.profile.facts.items():
                if normalize(question) == fact_key and str(answer).strip():
                    return str(answer)
            return None
        if source == "safe-fallback":
            return previous_answer
        return None

    @staticmethod
    def _match_one(answer: str, options: Iterable[str]) -> Optional[str]:
        target = normalize(answer)
        choices = list(options)
        for choice in choices:
            if normalize(choice) == target:
                return choice
        return None

    @classmethod
    def _derive_option(
        cls, answer: str, options: list[str], source: str, question_key: str
    ) -> Optional[str]:
        numeric_fields = (
            "profile.age",
            "profile.household_size",
            "profile.dependent_children_under_18",
        )
        if not any(source.endswith(field) for field in numeric_fields):
            return None
        try:
            value = float(answer)
        except ValueError:
            return None

        if source.endswith("profile.dependent_children_under_18") and re.search(
            r"\b(any|are there|do you have|does your household have)\b", question_key
        ):
            expected = "yes" if value > 0 else "no"
            binary = cls._match_one(expected, options)
            if binary is not None:
                return binary

        for option in options:
            label = option.casefold().strip()
            range_match = re.search(
                r"(\d+(?:\.\d+)?)\s*(?:-|–|—|to|through)\s*(\d+(?:\.\d+)?)",
                label,
            )
            if range_match and float(range_match[1]) <= value <= float(range_match[2]):
                return option
            number_match = re.search(r"\d+(?:\.\d+)?", label)
            if not number_match:
                continue
            boundary = float(number_match[0])
            if re.search(r"\b(under|less than|below)\b", label) and value < boundary:
                return option
            if re.search(r"\b(or younger|or less)\b", label) and value <= boundary:
                return option
            if ("+" in label or re.search(r"\b(or older|or more|at least)\b", label)) and value >= boundary:
                return option
            if re.search(r"\b(over|more than|above)\b", label) and value > boundary:
                return option
        return None

    @classmethod
    def _match_many(cls, answers: Iterable[str], options: Iterable[str]) -> list[str]:
        choices = list(options)
        return [match for answer in answers if (match := cls._match_one(answer, choices))]
