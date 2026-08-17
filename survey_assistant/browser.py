from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from playwright.sync_api import Page, TimeoutError as PlaywrightTimeoutError

from .engine import AnswerDecision, AnswerEngine
from .memory import MemoryStore


@dataclass
class PlannedAnswer:
    decision: AnswerDecision
    kind: str
    element_ids: list[str]
    option_labels: list[str]


@dataclass(frozen=True)
class AutonomousResult:
    pages_completed: int
    answers_filled: int
    submitted: bool
    reason: str


SCAN_SCRIPT = r"""
() => {
  const visible = el => !el.disabled && el.type !== 'hidden' &&
    !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const text = el => (el?.innerText || el?.textContent || '').trim();
  const labelFor = el => {
    if (el.labels?.length) return text(el.labels[0]);
    return el.getAttribute('aria-label') || el.placeholder || el.name || el.id || '';
  };
  const questionFor = el => {
    const fieldset = el.closest('fieldset');
    const legend = fieldset?.querySelector(':scope > legend');
    return text(legend) || labelFor(el);
  };

  const controls = [...document.querySelectorAll('input, select, textarea')].filter(visible);
  controls.forEach((el, index) => el.dataset.surveyAssistantId = `sa-${index}`);
  const output = [];
  const grouped = new Set();

  for (const el of controls) {
    const kind = el.tagName.toLowerCase() === 'select' ? 'select' :
      el.tagName.toLowerCase() === 'textarea' ? 'text' : el.type.toLowerCase();
    if (['submit', 'button', 'reset', 'file', 'password'].includes(kind)) continue;

    if (kind === 'radio' || kind === 'checkbox') {
      const fieldset = el.closest('fieldset');
      const groupControls = controls.filter(other => other.type === kind && (
        (fieldset && other.closest('fieldset') === fieldset) ||
        (!fieldset && el.name && other.name === el.name)
      ));
      const key = groupControls.map(x => x.dataset.surveyAssistantId).join('|');
      if (grouped.has(key)) continue;
      grouped.add(key);
      output.push({
        kind,
        question: questionFor(el),
        ids: groupControls.map(x => x.dataset.surveyAssistantId),
        options: groupControls.map(x => labelFor(x) || x.value),
      });
      continue;
    }

    output.push({
      kind,
      question: questionFor(el),
      ids: [el.dataset.surveyAssistantId],
      options: kind === 'select' ? [...el.options].filter(x => x.value).map(x => text(x)) : [],
    });
  }
  return output;
}
"""


class SurveyFiller:
    def __init__(
        self, page: Page, engine: AnswerEngine, memory: MemoryStore | None = None
    ):
        self.page = page
        self.engine = engine
        self.memory = memory

    def plan(self) -> list[PlannedAnswer]:
        controls: list[dict[str, Any]] = self.page.evaluate(SCAN_SCRIPT)
        planned: list[PlannedAnswer] = []
        for control in controls:
            options = control["options"] or None
            decision = self.engine.answer(control["question"], options)
            if decision is not None:
                planned.append(
                    PlannedAnswer(
                        decision=decision,
                        kind=control["kind"],
                        element_ids=control["ids"],
                        option_labels=control["options"],
                    )
                )
        return planned

    def apply(self, planned: list[PlannedAnswer]) -> None:
        for item in planned:
            answer = item.decision.answer
            if item.kind == "select":
                self._locator(item.element_ids[0]).select_option(label=str(answer))
            elif item.kind in ("radio", "checkbox"):
                answers = answer if isinstance(answer, list) else [answer]
                for option, element_id in zip(item.option_labels, item.element_ids):
                    if option in answers:
                        self._locator(element_id).check()
            else:
                self._locator(item.element_ids[0]).fill(str(answer))

    def _locator(self, element_id: str):
        return self.page.locator(f'[data-survey-assistant-id="{element_id}"]')

    def run_autonomously(
        self, min_confidence: float = 0.95, max_pages: int = 25
    ) -> AutonomousResult:
        answers_filled = 0
        completed_decisions: list[AnswerDecision] = []
        for page_number in range(1, max_pages + 1):
            plan = [
                item
                for item in self.plan()
                if item.decision.confidence >= min_confidence
            ]
            if not plan:
                return AutonomousResult(
                    page_number - 1,
                    answers_filled,
                    False,
                    "no high-confidence answers found",
                )

            self.apply(plan)
            answers_filled += len(plan)
            completed_decisions.extend(item.decision for item in plan)
            action = self._find_advance_action(plan)
            if action is None:
                return AutonomousResult(
                    page_number - 1,
                    answers_filled,
                    False,
                    "no Next or Submit control found",
                )

            control, is_submit = action
            before = self._page_signature()
            try:
                control.click(timeout=5_000)
                self.page.wait_for_timeout(750)
            except PlaywrightTimeoutError:
                return AutonomousResult(
                    page_number - 1,
                    answers_filled,
                    False,
                    "advance control could not be clicked",
                )

            advanced = self._page_signature() != before
            if is_submit and advanced:
                if self.memory is not None:
                    self.memory.remember(completed_decisions)
                return AutonomousResult(
                    page_number,
                    answers_filled,
                    True,
                    "submission completed and answers learned",
                )
            if not advanced:
                return AutonomousResult(
                    page_number - 1,
                    answers_filled,
                    False,
                    "survey did not advance; review required or validation failed",
                )

        return AutonomousResult(
            max_pages,
            answers_filled,
            False,
            f"stopped at the {max_pages}-page safety limit",
        )

    def _find_advance_action(self, plan: list[PlannedAnswer]):
        first_answer = self._locator(plan[0].element_ids[0])
        form = first_answer.locator("xpath=ancestor::form[1]")
        scope = form if form.count() else self.page.locator("body")
        controls = scope.locator(
            'button:visible, input[type="submit"]:visible, input[type="button"]:visible'
        )
        next_words = {"next", "continue", "proceed", "save and continue"}
        submit_words = {"submit", "finish", "complete", "done", "send"}
        next_control = None
        for index in range(controls.count()):
            control = controls.nth(index)
            label = (
                control.inner_text().strip()
                or control.get_attribute("value")
                or control.get_attribute("aria-label")
                or ""
            ).casefold()
            label = " ".join(label.split())
            if label in submit_words:
                return control, True
            if label in next_words and next_control is None:
                next_control = control
        return (next_control, False) if next_control is not None else None

    def _page_signature(self) -> str:
        return self.page.evaluate(
            "() => location.href + '|' + document.body.innerText.slice(0, 2000)"
        )
