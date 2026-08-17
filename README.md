# Honest Survey Assistant

The project now includes two clients:

- [`extension`](extension/README.md): a Chrome/Edge extension that works directly in
  the current browser tab and carries autonomous mode across survey pages.
- `survey_assistant`: the original Python/Playwright command-line client.

A local Python assistant that opens a survey in Chromium and pre-fills answers from
facts explicitly supplied by the user. It does not invent answers, answer from general
knowledge, or bypass survey protections. Review mode never submits the form; the
explicit autonomous mode can advance and submit it.

Use it only where automation is allowed by the survey's terms. Review the profile and
test the survey in review mode before enabling autonomous submission.

## Setup (Windows PowerShell)

Python 3.10 or newer is required.

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev]"
python -m playwright install chromium
```

For optional local GGUF reasoning, install the local-model extra and provide your own
instruction-tuned GGUF model:

```powershell
python -m pip install -e ".[dev,llm]"
```

Create and edit your private profile:

```powershell
survey-assistant init-profile
notepad profile.json
```

`profile.json` is ignored by Git. See `profile.example.json` for the format. Add exact
question-and-answer pairs under `facts` for survey-specific information. Only include
truthful answers you are comfortable using.

## Use

```powershell
survey-assistant fill "https://example.com/survey"
```

To let a local model map explicit profile evidence into differently worded choices:

```powershell
survey-assistant fill "https://example.com/survey" --model "models\assistant.gguf"
```

The model sees only explicit local profile evidence and must cite the supporting profile
keys. Its answer is rejected below 75% confidence or when it is not a literal offered choice.
Unknown questions use `Prefer not to answer`, `Decline to answer`, `Unknown`, or `N/A` only
when the form explicitly offers one; `Other` and `None of the above` are not used as substitutes
for missing facts.

1. Complete login, consent, or navigation manually in the opened browser.
2. Return to the terminal and press Enter.
3. Review the proposed answers and confirm whether to fill them.
4. Review the filled form in the browser and submit it manually if everything is right.

### Autonomous mode

To fill high-confidence answers, advance through pages, and click the final Submit
button without confirmation:

```powershell
survey-assistant fill "https://example.com/survey" --autonomous
```

Autonomous mode defaults to 85% minimum confidence and a 25-page safety limit. Both
can be changed:

```powershell
survey-assistant fill "https://example.com/survey" --autonomous `
  --min-confidence 0.98 --max-pages 10
```

Exact custom facts have 100% confidence; recognized profile fields have 98%; and fuzzy
custom-question matches use their actual similarity score. If the page cannot advance,
the assistant stops instead of guessing. Autonomous mode can submit a survey, so only
use it after checking the profile and confirming the survey permits automation.

### Persistent learning

Completed answer mappings are saved in `.survey-assistant/memory.sqlite3`. On later
surveys, the assistant recognizes identical and closely related question wording from
that memory. Learned mappings point back to profile fields, so a changed profile value
is used instead of replaying stale personal information. Removed custom facts are not
reused.

Autonomous runs learn only after the page visibly changes following final submission.
In review mode, the assistant asks whether you submitted without changing its answers
before saving them. Use `--memory PATH` to select a different memory database.

Questions that are ambiguous, absent from the profile, or incompatible with the
available choices are left unanswered. For example, an exact age is not guessed into
an age range; add the survey's wording and truthful response to `facts` instead.

## Tests

```powershell
python -m pytest
```
