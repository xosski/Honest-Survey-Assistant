from __future__ import annotations

from dataclasses import asdict
import json
from pathlib import Path
import re
from typing import Any, Iterable, Optional

from .engine import AnswerDecision, normalize
from .profile import UserProfile


class LocalLLMResolver:
    """Uses a local GGUF model to reinterpret explicit profile evidence."""

    def __init__(
        self,
        profile: UserProfile,
        model_path: str | Path,
        gpu_layers: int = 0,
        context_size: int = 4096,
        min_confidence: float = 0.75,
    ) -> None:
        try:
            from llama_cpp import Llama
        except ImportError as exc:
            raise RuntimeError(
                "Local GGUF support requires: pip install '.[llm]'"
            ) from exc

        path = Path(model_path)
        if not path.is_file():
            raise FileNotFoundError(f"GGUF model was not found: {path}")
        self.profile = profile
        self.min_confidence = min_confidence
        self.model = Llama(
            model_path=str(path),
            n_ctx=context_size,
            n_gpu_layers=gpu_layers,
            verbose=False,
        )

    def answer(
        self, question: str, choices: Optional[Iterable[str]] = None
    ) -> Optional[AnswerDecision]:
        options = [str(choice) for choice in choices or []]
        evidence = self._evidence()
        packet = {"question": question, "choices": options, "evidence": evidence}
        prompt = (
            "Answer the form question using only EVIDENCE_JSON. You may reinterpret an explicit value, "
            "including mapping it to a category or range, but must not invent or extrapolate a demographic, "
            "behavior, preference, opinion, or personal fact. If choices are supplied, answer with one literal "
            "choice. If the evidence is insufficient, answer null. Sources must contain only evidence keys that "
            "directly support the answer. Return JSON only: "
            '{"answer": string | null, "confidence": number, "sources": string[]}.\n'
            "EVIDENCE_JSON=" + json.dumps(packet, ensure_ascii=False)
        )
        try:
            response = self.model.create_chat_completion(
                messages=[{"role": "user", "content": prompt}],
                temperature=0,
                max_tokens=250,
                response_format={"type": "json_object"},
            )
        except Exception:
            return None
        try:
            content = response["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError):
            return None
        result = self._parse_json(content)
        if not result or result.get("answer") is None:
            return None

        try:
            confidence = max(0.0, min(float(result.get("confidence", 0)), 0.9))
        except (TypeError, ValueError):
            return None
        if confidence < self.min_confidence:
            return None

        sources = result.get("sources")
        if isinstance(sources, str):
            sources = [sources]
        if not isinstance(sources, list) or not sources:
            return None
        if any(str(source) not in evidence for source in sources):
            return None

        answer = str(result["answer"]).strip()
        if not answer:
            return None
        if options:
            answer = self._validate_option(answer, options)
            if answer is None:
                return None
        return AnswerDecision(
            question=question,
            answer=answer,
            source="local-llm:" + ",".join(str(source) for source in sources),
            confidence=confidence,
        )

    def _evidence(self) -> dict[str, Any]:
        values = asdict(self.profile)
        facts = values.pop("facts", {})
        evidence = {
            f"profile.{key}": value
            for key, value in values.items()
            if value not in (None, "", [])
        }
        evidence.update(
            {
                f"fact:{normalize(question)}": value
                for question, value in facts.items()
                if str(value).strip()
            }
        )
        return evidence

    @staticmethod
    def _parse_json(text: str) -> Optional[dict[str, Any]]:
        text = str(text or "").strip()
        try:
            parsed = json.loads(text)
            return parsed if isinstance(parsed, dict) else None
        except json.JSONDecodeError:
            match = re.search(r"\{.*\}", text, flags=re.DOTALL)
            if not match:
                return None
            try:
                parsed = json.loads(match.group(0))
                return parsed if isinstance(parsed, dict) else None
            except json.JSONDecodeError:
                return None

    @staticmethod
    def _validate_option(answer: str, choices: Iterable[str]) -> Optional[str]:
        target = answer.strip().casefold()
        return next(
            (choice for choice in choices if choice.strip().casefold() == target),
            None,
        )
