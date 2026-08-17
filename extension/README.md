# Browser extension

## Install in Chrome or Edge

1. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge).
2. Enable **Developer mode**.
3. Choose **Load unpacked** and select this `extension` directory.
4. Pin **Honest Survey Assistant** to the toolbar.
5. Open the extension's **Profile and settings** page and save truthful profile data.

Set specialized household facts there as well, including the number of children under
18 for whom you are a parent or guardian. Leaving a fact blank makes the assistant skip
that question; `0` is stored and selected as a real answer.

Occupation and industry can be saved separately. For clear occupation names, the
assistant can also derive the matching industry choice—for example, `Teacher` maps to
`Education`. Ambiguous occupations remain unanswered.

The settings page can store a Facebook/social profile URL as a source reference and
locally import the user's own JSON, HTML, or labeled-text profile export. Imported name,
age, location, occupation, industry, and interests are previewed before being applied;
the user must review them and save the profile. A URL alone is not scraped, and sensitive
traits are not inferred or imported.

The profile settings also contain an opt-in for agreeing to clearly identified survey
terms, privacy-policy acknowledgements, and participation consent. It is disabled by
default. Even when enabled, marketing, newsletter, recontact, and data-sharing choices
remain unanswered.

On a survey, click the toolbar button and choose either review mode or autonomous
completion. Autonomous mode fills each page, selects Next/Continue controls, resumes
automatically after ordinary full-page navigation or in-page updates, and can click the
final Submit control. Instruction pages without answer controls are advanced as well;
pages containing questions that cannot be answered truthfully still stop the run. The
maximum page setting limits the complete run, not just the first page. Learned mappings
are stored in browser-local extension storage.

If an extension update leaves an already-open survey tab without a content script, the
toolbar action reinjects the required scripts into that tab automatically. Chrome may
prompt for site access the first time.

The extension requests access to HTTP and HTTPS pages because content scripts must be
available after each page in a multi-page survey. It does not send profile or memory
data to a server. It deliberately stops on detected CAPTCHAs and does not read password,
file-upload, or hidden inputs.

When a known profile value does not fit any listed response, the assistant can select an
explicit `None of these`/`None of the above` choice. If the underlying fact is unknown, it
uses `Don't know` or `Prefer not to answer` when offered; it does not treat `None of these`
as a substitute for missing information.

An optional local Perseus fallback can categorize explicit profile facts into closed-choice
answers. From this project's root, start the bridge that loads the local Perseus checkout:

```powershell
python perseus-survey-bridge.py --model llama3.3
```

Then enable **Local Perseus LLM** in the extension settings. The bridge binds to loopback,
uses Perseus's local Ollama provider, and returns exact listed choices or profile-grounded
factual text drafts. Generated text is review-only and never receives autonomous confidence.
It does not invent open-ended opinions or bypass CAPTCHA protections.

Alternatively, the same bridge can load an instruction-tuned GGUF model directly without
Ollama. If port 8765 is already occupied, use another loopback port and update the endpoint
in extension settings:

```powershell
python -m pip install -e ".[llm]"
python perseus-survey-bridge.py --port 8766 --gguf-model "models\assistant.gguf"
```

The profile settings include a truthful profile/personality prompt for explicit first-person
facts that do not fit the structured fields. Perseus can categorize those statements, but it
may not infer unstated eligibility, demographics, behavior, or opinions. Unanswered questions
are retained locally and retried later. In review mode on ordinary pages, manually entered and
submitted answers are saved as confirmed mappings; unconfirmed model guesses are never learned.
An opt-in bounded-extrapolation setting treats the narrative as complete for ordinary household
roles. It can derive all/most grocery acquisition and routine household purchase responsibility
from living alone (including app orders) through whole-prompt semantic reasoning rather than a
keyword rule table, but it does not extrapolate unrelated sensitive facts.

## Practical limits

Standard HTML inputs, textareas, selects, checkboxes, and radio groups are supported.
Legacy frame-based surveys are supported by running inside their survey frames while ignoring
empty loader frames.
Ipsos/IIS GridProgressive radio and checkbox widgets are supported through their
visible question and answer interface, including internal auto-advance. Newer IISFish
pages are supported through their structured `IISFish.input()`/`IISFish.output()` API,
including ordinary categorical/open questions and categorical/open loop iterations.
Ipsos screening pages with collapsed accordion answer groups and Wicket AJAX navigation
are also supported. On unprotected classic Ipsos pages, legacy `.mrNext`/`_NNext`
navigation controls are recognized as well.
Numeric profile facts are deterministically converted to matching ranges and yes/no
choices when possible (for example, age `34` to `25-44`, or zero dependent children to
`No`). The assistant does not invent unknown personal facts or opinions.
Closed shadow DOM, canvas controls, inaccessible cross-origin frames, unusual custom
widgets, browser internal pages, and CAPTCHA-protected flows may require manual work.

## Test the matching engine

```powershell
node extension/tests/engine.test.js
```
