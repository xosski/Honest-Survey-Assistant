from __future__ import annotations

import argparse
from pathlib import Path

from playwright.sync_api import sync_playwright

from .browser import SurveyFiller
from .engine import AnswerEngine
from .memory import MemoryStore
from .profile import UserProfile


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Pre-fill a survey using only facts in a local profile."
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    init = subparsers.add_parser("init-profile", help="Create an empty profile")
    init.add_argument("--output", default="profile.json")

    fill = subparsers.add_parser("fill", help="Open and pre-fill a survey")
    fill.add_argument("url")
    fill.add_argument("--profile", default="profile.json")
    fill.add_argument("--model", help="Path to an optional local instruction-tuned GGUF model")
    fill.add_argument("--gpu-layers", type=int, default=0)
    fill.add_argument("--llm-context", type=int, default=4096)
    fill.add_argument(
        "--autonomous",
        action="store_true",
        help="Fill high-confidence answers and advance or submit without review",
    )
    fill.add_argument("--min-confidence", type=float, default=0.85)
    fill.add_argument("--max-pages", type=int, default=25)
    fill.add_argument("--memory", default=".survey-assistant/memory.sqlite3")
    return parser


def main() -> None:
    args = build_parser().parse_args()
    if args.command == "init-profile":
        output = Path(args.output)
        if output.exists():
            raise SystemExit(f"Refusing to overwrite existing file: {output}")
        UserProfile().save(output)
        print(f"Created {output}. Add truthful facts before running a survey.")
        return

    profile = UserProfile.from_file(args.profile)
    local_llm = None
    if args.model:
        from .local_llm import LocalLLMResolver

        local_llm = LocalLLMResolver(
            profile=profile,
            model_path=args.model,
            gpu_layers=args.gpu_layers,
            context_size=args.llm_context,
        )
    with MemoryStore(args.memory) as memory, sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=False)
        page = browser.new_page()
        page.goto(args.url, wait_until="domcontentloaded")
        filler = SurveyFiller(page, AnswerEngine(profile, memory, local_llm), memory)
        if args.autonomous:
            result = filler.run_autonomously(args.min_confidence, args.max_pages)
            print(
                f"Filled {result.answers_filled} answers across "
                f"{result.pages_completed} page(s). {result.reason}."
            )
            browser.close()
            return

        print("Complete any login or navigation in the browser, then press Enter here.")
        input()
        plan = filler.plan()
        if not plan:
            print("No questions could be answered from the profile.")
        else:
            print("\nProposed answers:")
            for item in plan:
                print(
                    f"- {item.decision.question}: {item.decision.answer} "
                    f"({item.decision.source}, {item.decision.confidence:.0%} confidence)"
                )
            confirmation = input("\nFill these fields? [y/N] ").strip().casefold()
            if confirmation in {"y", "yes"}:
                filler.apply(plan)
                print("Fields filled. Review them in the browser; this tool will not submit.")
                learned = input(
                    "After submitting, did you keep these answers unchanged? [y/N] "
                ).strip().casefold()
                if learned in {"y", "yes"}:
                    memory.remember(item.decision for item in plan)
                    print("Completed answers saved to persistent memory.")
            else:
                print("No fields changed.")

        input("Press Enter to close the browser...")
        browser.close()


if __name__ == "__main__":
    main()
