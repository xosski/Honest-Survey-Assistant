from __future__ import annotations

from dataclasses import dataclass
from difflib import SequenceMatcher
from pathlib import Path
from typing import TYPE_CHECKING, Iterable, Optional
import json
import sqlite3

if TYPE_CHECKING:
    from .engine import AnswerDecision


@dataclass(frozen=True)
class LearnedMapping:
    question: str
    source: str
    previous_answer: str | list[str]
    confidence: float


class MemoryStore:
    """Persistent mappings learned only from completed surveys."""

    def __init__(self, path: str | Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.connection = sqlite3.connect(self.path)
        self.connection.execute(
            """
            CREATE TABLE IF NOT EXISTS learned_answers (
                question_key TEXT PRIMARY KEY,
                question TEXT NOT NULL,
                source TEXT NOT NULL,
                answer_json TEXT NOT NULL,
                completions INTEGER NOT NULL DEFAULT 1,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        self.connection.commit()

    def __enter__(self) -> "MemoryStore":
        return self

    def __exit__(self, *_args) -> None:
        self.close()

    def close(self) -> None:
        self.connection.close()

    def remember(self, decisions: Iterable["AnswerDecision"]) -> None:
        from .engine import normalize

        rows = []
        for decision in decisions:
            source = decision.source.removeprefix("memory → ")
            rows.append(
                (
                    normalize(decision.question),
                    decision.question,
                    source,
                    json.dumps(decision.answer, ensure_ascii=False),
                )
            )
        self.connection.executemany(
            """
            INSERT INTO learned_answers
                (question_key, question, source, answer_json)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(question_key) DO UPDATE SET
                question = excluded.question,
                source = excluded.source,
                answer_json = excluded.answer_json,
                completions = learned_answers.completions + 1,
                updated_at = CURRENT_TIMESTAMP
            """,
            rows,
        )
        self.connection.commit()

    def find(self, question_key: str) -> Optional[LearnedMapping]:
        rows = self.connection.execute(
            """
            SELECT question_key, question, source, answer_json, completions
            FROM learned_answers
            """
        ).fetchall()
        if not rows:
            return None

        similarity, row = max(
            ((SequenceMatcher(None, question_key, item[0]).ratio(), item) for item in rows),
            key=lambda match: match[0],
        )
        if similarity < 0.9:
            return None

        _, question, source, answer_json, completions = row
        reliability = min(1.0, 0.99 + max(0, completions - 1) * 0.005)
        return LearnedMapping(
            question=question,
            source=source,
            previous_answer=json.loads(answer_json),
            confidence=(0.5 + similarity * 0.5) * reliability,
        )
