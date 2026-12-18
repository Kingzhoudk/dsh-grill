# 拷问 (Grill) mode — DSH plugin

A per-conversation switch in the composer tool row, leading the
`conversation.input.left` group. The permission selector and the plan chip
render before that group in their own mode cluster, so the switch is not
literally adjacent to the permission selector. While it is on, every user
request must pass a hard, adversarial analysis gate before the agent plans or
executes:

1. interrogate the request — the goal versus the outcome actually asked for,
   every premise (verified against the workspace where possible), scope,
   inputs, constraints, vague terms expanded into their readings,
   contradictions, silent assumptions and the acceptance test;
2. classify every finding strictly: only a reversible, invisible, costless
   default may be non-blocking; when unsure it is blocking; every non-blocking
   default is still listed as an explicit assumption;
3. on any blocking finding, stop and ask through `ask_user_question`, naming
   the exact ambiguity, the cost of guessing wrong, 2–4 concrete options
   (recommended first) and a concrete repair proposal — and ask at least one
   genuine premise-challenging question when the request rests on one;
4. keep re-analyzing and grilling after each answer until no blocking finding
   remains and the premise challenge is resolved; non-answers ("随便", "都行",
   "你决定") never close a question;
5. weigh the task: trivial work (one file, read-only, reversible, obvious
   acceptance and fully unambiguous after step 4) is done directly with a
   one-line reading and the assumption list; anything non-trivial (multiple
   files, a new feature, a change to shared or user-visible behavior, plugins/
   profiles/prompt policy, an irreversible step, or any doubt) is **planned
   and then stopped** — no state-changing tool call until the user approves;
6. the non-trivial plan message carries the confirmed requirements, a premise
   check, exact file paths and per-file changes, behavior before/after,
   verification, the strongest objection, risks and rollback, the choices that
   would otherwise be decided silently, the work explicitly not being done,
   and a go-ahead line; approval is requested through `ask_user_question` in
   the same turn (`Approve and execute` / `I want to change the plan` /
   `Stop for now`) and covers only the written plan.

The gate applies to later messages too, including short follow-ups such as
"继续" or "改一下", but a follow-up that continues an already approved plan is
acted on rather than re-planned; a follow-up that changes scope or contradicts
a settled requirement is a new request.

## Intensity levels and host gate

`/grill standard|hard|max` (or the composer level menu) selects a level:

| Level | Prompt | Host gate |
| --- | --- | --- |
| `standard` | base protocol | off |
| `hard` (default) | base protocol + gate addendum | non-allowlisted tool calls are denied until this user turn has 1 actually answered question item |
| `max` | hard text + maximum-intensity addendum | the same, with 2 answered question items |

The gate state is derived from the existing session log, not from a new event
type: a `turn/start` resets the count; an `ask_user_question` call counts only
when its result contains at least one non-empty `selected` or `custom` answer;
a timed pending reply counts through its `user-question-reply` message. Skips,
errors, pending results and prose without the tool do not count. The host
checks the gate in the `tools/pre-execute` waterfall and returns a
`GRILL_GATE_CLOSED` denial with a model-facing reason; the tool body never runs.
`ask_user_question`, built-in read-only tools and a deployment's `allowTools`
list stay usable while the gate is closed. Everything else — including `bash`,
`edit`, `write`, plugin management, agent orchestration and unknown/MCP tools —
is gated by default.

At `hard`/`max` the gate addendum overrides the trivial-work shortcut and the
"continue an already approved plan without a new question" rule: every user
turn that will change state needs its required answered question(s) first,
including `继续`; trivial work and continuations may use a one-line confirmation
question. Delegated subagents are exempt from the host gate (they cannot ask a
human; their prompt exception reports blocking questions back to the parent),
and the gate/max addenda are omitted from subagent prompts. `standard` keeps
the prompt-only behaviour for workflows that must not be blocked.

## How it works

- The mode and level are **per Session and log-derived**. `/grill on`,
  `/grill off`, `/grill toggle`, `/grill status` and `/grill standard|hard|max`
  are ordinary slash commands; the `grill` session projection folds the existing
  `command/run` / `command/done` events plus the `turn`/`tool` events that carry
  the gate count, so resume, fork and replay restore both the switch and the
  level without any custom session event type. `toggle` is resolved inside the
  fold from the state it applies to, so replaying `toggle` twice lands where
  the user saw it land; `on` and `toggle` keep the current level, and a level
  name turns the mode on at that level. The published view is
  `{ active, level }`.
- While the folded state is active, the host contributes the `grill:policy`
  prompt section to every model request of that Session (placed just after the
  plan-mode policy section). At `hard`/`max` it carries the gate addendum (and
  at `max` the maximum-intensity addendum); at `standard` it is the base
  protocol only. Inactive Sessions carry no extra prompt text.
- The composer switch is only a surface: clicking it executes `/grill on` or
  `/grill off` through the same command path, and the projection frame updates
  the switch. The adjacent level button opens a menu and executes
  `/grill standard|hard|max`. There is no separate client-side mode state.
- The command is also usable directly: type `/grill`, `/grill on`,
  `/grill off`, `/grill toggle`, `/grill status` or
  `/grill standard|hard|max` in any conversation. `/grill` with no argument
  turns the mode **on** (only `toggle` flips it).
- **Host gate.** When the active level is `hard` or `max`, the host installs a
  `tools/pre-execute` listener. A non-allowlisted call is denied with
  `GRILL_GATE_CLOSED` while the current turn has fewer answered question items
  than the level requires. Subagent sessions (`origin === 'subagent'`) are
  exempt; the parent's own `subagent`/`workflow`/other non-allowlisted calls are
  not.
- **Subagents.** A forked subagent is seeded with the parent's log prefix, so an
  enabled mode reaches it and the protocol applies there too. A *spawned*
  subagent starts from a fresh log with no `/grill` event of its own, so the
  host inherits an active parent through the parent's live agent or its durable
  projection — that inheritance survives a restart. An explicit `/grill off` in
  the child outranks the inherited value. The inherited state includes the
  intensity level. A delegated child cannot ask a human (its
  `ask_user_question` is refused with `DELEGATED_CALLER`), so the protocol
  carries a subagent exception that turns a blocking finding into "stop and
  report it in your final result". That exception is appended to the built-in
  text and to any custom `section` (see Configuration). The host gate does not
  apply to delegated children; their prompt drops the gate/max addenda so the
  protocol does not ask them to call a tool they cannot use.

## Environments without a composer

The composer switch is only a surface; the host half needs nothing but a command
registry and a system-prompt section, so the mode is available in every DSH
environment:

| Environment | How the mode is selected |
| --- | --- |
| Web / Desktop | the composer switch, or any `/grill …` command |
| IM relay (Feishu/WeChat/…) | the `/grill …` command in the chat; that plugin's question cards answer `ask_user_question` |
| ACP / SDK client | the `/grill …` command over the session's command endpoint |
| `dsh headless`, scheduled prompt | `defaultActive: true` on the row (nobody can type a command first), or a resumed session that already carries the state |

Headless and other no-human environments: at `hard`/`max` the host gate stays
closed because no human can answer `ask_user_question`, so non-allowlisted
tools are denied and the agent stops by the environment fallback. Use
`defaultIntensity: standard` (or leave the mode off) for automation that must
keep running without a human.

`ask_user_question` is not always answerable: a headless one-shot run, an ACP/SDK
client, a scheduled task or a preset without the tool rejects it with
`NO_PROVIDER`, and a delegated child gets `DELEGATED_CALLER`. The host therefore
appends an **environment exception** to the protocol: the agent writes the
blocking questions and recommended options into the answer, continues on the
recommendation only for trivial reversible work, and stops before any
non-trivial or irreversible step so the next message can approve it. The
exception is appended to the built-in text and to any custom `section` unless
that section already names `NO_PROVIDER` (see Configuration).

When a plan-mode policy section is present, that policy owns the plan-and-stop
mechanism: grill keeps its analysis and questions, folds its plan requirements
into the submitted plan, and asks for approval once instead of twice.

## Bundle layout

| File | Role |
| --- | --- |
| `index.js` | Host half: projection unit (level + gate state), `/grill` command, `grill:policy` prompt section, `tools/pre-execute` gate, row-config validation |
| `client.js` | Browser half (Web/Desktop): the composer switch and level menu registered in `conversation.input.left` |
| `cordis.patch.yml` | Inserts the Host row into the profile |
| `locale/*.json` | Plugin Manager metadata (title/description) |
| `icon.svg` | Original artwork for the plugin inventory |
| `scripts/test.mjs` | Runs both integration scripts against a DSH source checkout |
| `tests/*.mts` | Integration scripts for the host and browser halves |

## Configuration

The plugin row accepts six optional fields:

```yaml
- id: grill
  name: 'dsh-grill'
  config:
    section: |-
      ...custom model-facing protocol text...
    appendSubagentNote: true
    appendEnvironmentNote: true
    defaultActive: false
    defaultIntensity: hard
    allowTools: []
```

`section` replaces the default prompt protocol; leave it out (or blank) to use
the built-in text documented above. `appendSubagentNote` (default `true`)
appends the subagent exception to whichever text is in effect, so overriding
the protocol never re-enables `ask_user_question` inside a delegated child. Set
it to `false` only when the custom `section` already carries its own delegated
agent rule; an author-supplied text that names `DELEGATED_CALLER` is detected
and left alone.

`appendEnvironmentNote` (default `true`) appends the environment exception
described above, on the same terms as the subagent one: a custom `section` that
already names `NO_PROVIDER` is left alone, and setting the flag to `false` opts
out. `defaultActive` (default `false`) starts every Session in interrogation
mode, which is how a one-shot environment preselects the mode; `/grill off`
still turns it off, and the choice is durable per Session.

`defaultIntensity` (default `hard`) selects the initial level for Sessions whose
log carries no level command. `allowTools` (default `[]`) extends the host
gate's read-only allowlist with additional tool names for this deployment; the
built-in allowlist covers DSH core read tools and common search/research tools,
but a deployment using custom read-only MCP/plugin tools should list them here
if it wants them usable before the first answer. Everything not on the
allowlist is gated at `hard`/`max`.

Invalid configuration fails the read at plugin load instead of being ignored:
`section` must be a string, the two append flags and `defaultActive` must be
booleans, `defaultIntensity` must be `standard`, `hard` or `max`, `allowTools`
must be an array of non-empty strings, unknown keys are rejected with the key
names, and a blank `section` falls back to the built-in text. The effective
protocol, including the longest gate/max addenda it can receive, is capped at
20000 characters.

## Install

Install the bundle from its git repository:

```sh
dsh plugin add github:Kingzhoudk/dsh-grill
# or the explicit git spec
dsh plugin add git+https://github.com/Kingzhoudk/dsh-grill.git
```

The plugin manager records the dependency and enables the bundle. The Host row
activates through the live profile patch; the browser half is served as a client
module and appears in the composer of every conversation after the page picks up
the new client graph.

The package declares `engines.dsh: ">=0.2.2-rc.1 <0.4.0"`, so the plugin manager
accepts both the 0.2.x line and the 0.3.0 release candidates it was exercised
against, and refuses later incompatible runtimes. The range is written
explicitly because prereleases participate in the check and `^0.2.2` would
reject `0.2.2-rc.1`.

## Testing

`tests/*.mts` are integration programs, not `node:test` suites: they import real
Harness internals, so they need a DSH source checkout on the module-resolution
path. `scripts/test.mjs` copies them into that checkout, runs both with `tsx`,
and removes the scratch directory:

```bash
# from this package
DSH_CHECKOUT=/path/to/deepseek-harness node scripts/test.mjs   # or: DSH_CHECKOUT=... npm test
```

`DSH_CHECKOUT` is required and must point at a deepseek-harness source checkout;
`DSH_GRILL_PLUGIN` defaults to this package. The runner exits non-zero when a
script fails or the checkout lacks `tsx`, `jsdom`, or `@testing-library/react`.
It prints `GRILL_HOST_INTEGRATION_OK` / `GRILL_CLIENT_OK` on success.

## Verification

Both halves were exercised before delivery and are re-exercised by `npm test`:

- **Host** — a real Harness host context (session log, projection registry,
  system prompt, command registry, tools service, agent loop with a scripted LLM
  adapter) runs with the plugin mounted. `/grill on|max|standard|off` commits
  through the real command executor and publishes `{ active, level }`; the
  effective protocol carries the gate addendum at `hard`/`max`, the max
  addendum only at `max`, and neither at `standard`; toggling off retires the
  section; an invalid argument errors without changing state; `/grill status`
  reports the level and `/grill toggle` flips the durable state while keeping
  the level. The fold is checked directly for replay safety, level changes,
  `toggle` resolution and reference stability, and for gate counts: non-empty
  answers count, skips/errors/pending results do not, timed pending replies
  count, and a new turn resets. The state view is checked for spawned-child
  inheritance (including level), explicit-off precedence and gate thresholds.
  A real spawned subagent inherits the mode but receives neither the gate nor
  max addendum. With dummy write/read tools on the real `tools/pre-execute`
  pipeline, the gate denies `edit` and an unknown MCP tool with
  `GRILL_GATE_CLOSED` before their bodies run, allows allowlisted reads, opens
  after the required answered items at `hard` and `max`, stays off at
  `standard`/`off`, exempts subagents, and honours a configured `allowTools`.
  The row config is checked for type, unknown-key, size, duplicate-marker and
  addendum-budget rejection.
- **Client** — the real `client.js` bundle is loaded through a stand-in
  `window.__ModuleLoader__` and the registered slot component mounted with the
  Harness React instance: it renders `role="switch"` in both states, clicking
  executes `/grill on` / `/grill off`, the level button shows the projected
  level (falling back to `hard`) and its menu executes `/grill standard` etc.,
  the menu closes on choice/Escape/outside press, a failed command surfaces in
  the title without crashing the slot, a denied `commands/execute` disables the
  controls, a handler error outcome is shown, a response that settles after a
  Session switch is dropped, and missing optional props degrade gracefully.
- **Installed profile** — the bundle installs with `application: applied`, the
  host row reports `fiberPhase: active`, the live page's
  `conversation.input.left` slot lists the active `grill-switch` occupant at
  `order: 10` (leading that group; the permission selector and plan chip render
  before the group), and the localized Plugin Manager title/description and icon
  resources resolve from the package.

Not verified without browser control: the rendered pixels (exact spacing and
light/dark appearance) and a literal mouse click in the running page. If an
already-open tab does not show the switch, refresh the page once to pick up the
new client module graph. Non-Web environments were not booted here: the host
half is exercised directly (command registry, projection, prompt assembly), and
the environment exception is asserted in the prompt text, but no live IM,
ACP/SDK or headless run is part of this suite.

## Uninstall

Remove the bundle with the Harness plugin manager (`remove_bundle`,
target `dsh-grill`); the profile patch selection and dependency entry are
cleaned up by the manager.

## License

MIT — see [LICENSE](LICENSE).
