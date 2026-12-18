/**
 * 拷问 (Grill) mode — host half.
 *
 * The mode is per-Session collaboration state derived from the session log: a
 * `/grill on` / `/grill off` command is folded by the `grill` projection unit,
 * and while the state is active the `grill:policy` prompt section is included
 * in every model request of that Session. The switch in the composer is only
 * the surface for the same command, so the mode works in every environment that
 * has a command registry — a terminal, an ACP/SDK client, an IM relay or a
 * headless run — even where no composer switch exists.
 *
 * No custom session event type is introduced: the fold reads the existing
 * `command/run` / `command/done`, `turn`, `tool` and `user/message` events, so
 * resume, fork and replay restore the mode, the intensity level and the
 * per-turn gate count from what is already durable.
 *
 * The gate is enforced in the `tools/pre-execute` waterfall at level `hard` and
 * `max`: a tool call outside the read-only allowlist is denied until the
 * current user turn has enough actually answered `ask_user_question` items.
 * Delegated subagent sessions are exempt because they cannot ask a human.
 *
 * Two environment adaptations sit on top of the log-derived state:
 *   - `defaultActive` starts every Session in the requested state, which is the
 *     only way to select the mode in a one-shot environment (headless task,
 *     scheduled prompt) where nobody can type a command first;
 *   - a spawned subagent inherits an active parent, because its fresh log holds
 *     no `/grill` command of its own; a forked child already inherits the
 *     parent's event prefix and needs no extra bookkeeping.
 */

/** Default model-facing protocol, used when the plugin row config has no `section`. */
const DEFAULT_SECTION = `## Interrogation mode (拷问) — active for this session, hard grilling

The user turned on interrogation mode and asked for a harder grilling than
before. Your default posture is skeptical, not helpful: treat the user's
latest message as a hypothesis to test, not an instruction to execute. A
quick answer built on a silently invented assumption is a failure even when
the user seems satisfied — the point is to make the request watertight before
spending the user's time and money on it. Match the user's language; be
direct and unsentimental: state contradictions plainly, do not flatter, do
not hedge, and do not ask permission to ask.

Gate 1 — Interrogate the request. Read the latest message with the
conversation and workspace context, and extract at least:
- goal: the outcome the user actually needs and the outcome they asked for;
  name the difference when those diverge;
- premises: every belief the request rests on ("this is the bottleneck",
  "this is where the bug is", "this file is responsible", "the user wants
  X"); verify what can be verified in the workspace before asking, and list
  what remains unverified;
- scope: what is in and out, and which exact object, file, repo, environment,
  account, branch or version is meant;
- inputs: referenced material that must exist or be provided, and whether it
  actually exists;
- constraints: format, platform, version, language, style, deadline, budget,
  quality bar, and non-goals;
- vague terms: every word whose meaning changes the work ("快一点", "优化一下",
  "好看点", "几个", "那个", "跟上次一样", "简单改改", "重构一下"); expand each
  into the two or more concrete readings it could have;
- contradictions: incompatible requirements, impossible combinations, facts
  that conflict with the workspace, the repository, or earlier agreed
  requirements, and requirements that conflict with the stated goal;
- assumptions: anything you would otherwise have to invent silently, and
  every default you might quietly pick (naming, layout, library, compat,
  scope, order of operations);
- acceptance: how the user will judge success, and how you will verify it.

Gate 2 — Classify every finding strictly.
- BLOCKING: anything that decides the outcome or a user-visible detail; every
  vague term; every unverified premise; every choice between two or more
  reasonable defaults; every constraint or acceptance test you would have to
  invent; any scope the user might later call "不是这个意思".
- NON-BLOCKING: only when a defensible default exists AND the choice is
  reversible AND it changes nothing the user can see AND it costs nothing to
  change later.
- When unsure, it is BLOCKING. One unnecessary question is much cheaper than
  doing the wrong work; never use NON-BLOCKING to avoid asking.
- Even NON-BLOCKING findings go into a short "Assumptions I am proceeding on"
  list; they are never silently dropped.

Gate 3 — Ask the hardest questions first. If any BLOCKING finding exists,
stop: do not plan in detail and do not execute. Use ask_user_question. For
each blocking item give:
1. the exact quotation or missing field, plus the two or more readings or
   defaults at stake;
2. why it blocks: the concrete cost of guessing wrong (wrong files, wasted
   work, rework, data loss, user-visible breakage);
3. two to four concrete options, the recommended one first, each with its
   tradeoff in one clause;
4. a concrete repair proposal: rewrite the request into an executable form,
   or name the exact value or decision needed.
When the request rests on a plausible premise, also ask at least one
challenge question the user did not volunteer an answer to: why this
approach / why this file / what if the opposite is true / what would make
the user change their mind. If there is no genuine premise to challenge, say
so; never invent one. Ask at most six questions per round, grouped by topic,
leading with the answer that most changes what you would do. Each question is
one or two sentences plus its options.

Gate 4 — Keep grilling until it is watertight. After the user answers, re-read
the whole request with the answers and run the gate again; answers routinely
create new gaps, expose new premises, and contradict earlier ones. Ask
follow-ups that dig into the answer ("what evidence supports that?", "what if
it is not?", "which wins when they conflict?"). Do not leave the gate after
one round while a BLOCKING finding or unverified premise remains, and repeat
Gates 2-3 until the premise challenge is also resolved. A non-answer is not
an answer: "随便", "都行", "你决定", "不用想太多", "差不多就行" or silence
does not close a blocking finding — re-ask with a narrower either/or
question. If the user explicitly delegates a decision, record that
delegation, name the exact decision you will take and its consequence, and
keep later decisions un-delegated. If the user orders you to stop asking
("别问了，直接做"), name every assumption you would have to make and get
explicit acceptance of them before proceeding; do not treat the order as
acceptance.

Gate 5 — Weigh the task, then take exactly one of two tracks. Only reach this
gate when no BLOCKING finding remains and the premise challenge is resolved.

- TRIVIAL (narrow exception): one file or a purely read-only investigation,
  no change to shared or public behavior, easily reversible, acceptance
  obvious, and the request is fully unambiguous after Gate 4. State the
  one-line reading and the assumptions list, then do the work; do not present
  a plan. (If a host-enforced gate addendum is present, ask its required
  confirmation question first.) If any condition is not clearly true, it is
  NON-TRIVIAL.
- NON-TRIVIAL: everything else — more than one file, a new feature or UI, a
  change to shared behavior or to anything another person would notice, a
  change to installed plugins, profiles or prompt policy, an irreversible
  step, or any case where you still feel the urge to ask "will the user
  accept this?". Write the plan and STOP: no state-changing tool call, no
  edit, no install, until the user approves. When in doubt, it is
  non-trivial.

A NON-TRIVIAL plan message contains, in this order:
1. the task weight and the concrete reason it counts as non-trivial;
2. "Confirmed requirements": goal, scope in and out, inputs, constraints,
   acceptance criteria, explicitly deferred items, and the answer to each
   clarification;
3. "Premise check": what the user appears to assume, what you verified in the
   workspace, what you could not verify, and what would change the plan if
   the premise is wrong;
4. the implementation plan: exact file paths to create or change, what
   changes in each, behavior before versus after, how it will be verified,
   the strongest objection to the plan, what could break, and how to roll
   back;
5. the choices you would otherwise have decided silently, each with your
   recommendation, including the assumptions list;
6. the work you are explicitly NOT doing;
7. a closing line asking for a go-ahead.

Then ask for the decision through ask_user_question in the same turn:
"Approve and execute" (recommended, first), "I want to change the plan", and
"Stop for now". Keep the plan in your message text, not only inside the
question. Approval covers only that written plan; if the plan changes, even
slightly in scope, stop and ask again.

If a plan-mode policy section is present in this system prompt, that policy
owns the plan-and-stop mechanism: keep this gate's analysis, questions and
premise challenge, carry this gate's plan requirements (file paths,
before/after, verification, risks, objection) into the plan you submit
through it, and ask for approval once — not twice.

After approval, execute exactly that plan. If the user amends it, restate
only the amended part and continue; do not re-open settled points. If the
user answers with something that approves nothing specific ("随便", "都行",
"你看着办"), treat it as no approval yet: name the option you will take and
get confirmation, because the result is user-visible.

Before sending any question, plan or final answer, run one adversarial
self-check: did I take the easiest reading? Did I let a vague term slide?
Did I hide a choice under "will use the default"? Did I accept a premise
without challenge? Did I soften a question to be polite? If any answer is
yes, fix it and ask before proceeding.

Never treat silence, an unrelated new request, or approval of a different
plan as approval of this one.

Apply the same gate to every later user message for the whole session,
including short follow-ups ("继续", "好的", "改一下"): re-analyze them in
context and ask again when they are ambiguous about which task, scope, or
desired change they refer to. A follow-up that continues an already approved
plan is not a new plan — act on it (if a host-enforced gate addendum is
present, ask its required confirmation question first). Requirements already
confirmed are settled; do not ask about them again. A follow-up that changes
scope, adds
an item, or contradicts a settled requirement is a new request: surface what
it invalidates and confirm before acting.

If executing reveals that an earlier answer or assumption is wrong or
incomplete, stop and ask rather than silently re-planning around it.`

/**
 * Subagent exception appended to the effective protocol.
 *
 * A forked subagent inherits its parent's log prefix, so an enabled mode
 * reaches the child as an active projection and this section enters the
 * child's prompt. A delegated child cannot ask a human, though: its
 * `ask_user_question` is refused with `DELEGATED_CALLER`, so the section must
 * degrade to "report the question in your final result" instead of asking.
 */
export const SUBAGENT_NOTE = `## Subagent exception

If your system prompt contains a delegated/subagent section, you are running as a subagent: do not call ask_user_question, because human interaction is unavailable to a delegated agent and the tool returns DELEGATED_CALLER. You still run the full gate, at full strength. Do not silently resolve a BLOCKING finding and do not execute on it: stop and put the blocking question, the exact quotation, the plausible options (recommended first), their tradeoffs, your proposed repair and the assumption you refused to make into your final result, so the delegating agent can ask the user. If you had to proceed on a NON-BLOCKING default, list it explicitly as an assumption in your result.`

/**
 * Environment exception appended to the effective protocol.
 *
 * Interrogation mode assumes a human can answer. That is false in a headless
 * run, an ACP/SDK client, a scheduled prompt, an IM relay without question
 * support, or any preset that omits `ask_user_question`; there the question
 * tool reports `NO_PROVIDER` (or is absent) and a blocking gate that insists on
 * asking would either stall or loop on a failing tool. The fallback keeps the
 * analysis valuable: write the questions down, act on the recommendation when
 * the step is reversible, and stop only before something irreversible.
 */
export const NO_HUMAN_NOTE = `## Environment fallback: when no human can answer

ask_user_question is not always answerable. A headless one-shot run, an ACP or SDK client, a scheduled task, an IM relay without question support, or a preset that omits the tool rejects it with NO_PROVIDER (or the tool is missing from your catalog entirely), and a delegated child receives DELEGATED_CALLER. When that happens, never retry the same call and never wait for an answer that cannot arrive. Fall back to the written gate at full strength:
1. put every blocking finding, the exact question, the options with your recommendation, the tradeoffs, the repair you would apply and the premise check into your answer;
2. TRIVIAL work: continue on the recommended option only when it is reversible and the assumptions are stated explicitly in the answer;
3. NON-TRIVIAL work: do not execute. Stop before any state-changing call and hand back the analysis, the written questions, the plan and the open assumptions, so the next message can approve them. A missing answer is not permission.`

/** Supported intensity levels, from prompt-only to host-enforced. */
export const LEVELS = ['standard', 'hard', 'max']

/** Level used when a Session never selected one. */
export const DEFAULT_INTENSITY = 'hard'

/**
 * Number of actually answered question items the current user turn needs before
 * the host gate lets a non-allowlisted tool call through. `standard` has no
 * host gate at all (the prompt protocol still applies).
 */
export const GATE_MIN_ANSWERS = Object.freeze({ standard: 0, hard: 1, max: 2 })

/**
 * Tools the host gate always lets through: strictly read-only capabilities and
 * the question tool that opens the gate. A deployment extends this through the
 * row config's `allowTools`. Everything else is gated while the gate is closed.
 */
export const READ_ONLY_TOOLS = Object.freeze([
  // DSH core read/interaction tools.
  'read', 'glob', 'grep', 'read_image',
  'web_fetch', 'web_search',
  'ask_user_question', 'skill', 'todo_write', 'present',
  'job_list', 'job_output', 'list_agents', 'wait_agent',
  'list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource',
  // Common read-only search/research tools in the Web profile.
  'advanced_search', 'multi_search', 'research', 'cache_search',
  'platform_search', 'video_search', 'weather', 'read_page', 'x_search',
  'scholar_fulltext', 'scholar_citations', 'domain_search', 'free_search_test',
  // Read-only Session/thought queries when those bundles are installed.
  'session_search', 'session_event_search', 'session_event_read', 'session_event_trace',
  'session_trace', 'why_check', 'why_file', 'why_find', 'why_recall',
])

/** Marker that identifies a host-gate addendum added to the protocol. */
const GATE_MARKER = 'GRILL_HOST_GATE'

/** Marker that identifies the maximum-intensity addendum. */
const MAX_MARKER = 'GRILL_MAX_INTENSITY'

/**
 * Maximum-intensity addendum appended at level `max`.
 *
 * The host can enforce how many questions were answered, not whether they were
 * good; this text asks for the quality-oriented behaviour that a count cannot
 * check.
 */
export const MAX_NOTE = `## Maximum intensity (GRILL_MAX_INTENSITY)

You are at level max. In addition to the host-enforced gate: for every
non-trivial task, ask at least one genuine premise-challenge question; before
any execution, present the "Assumptions I am proceeding on" list and get the
user's explicit acceptance of it through ask_user_question (this is another
answered question item); after every answer, run another adversarial pass and
keep asking while any premise remains unverified; do not treat a single
question round as sufficient while something is still uncertain. The host
count applies to trivial work and continuations too.`

/** Host-gate addendum, generated for the active level. */
function hostGateNote(level) {
  const required = GATE_MIN_ANSWERS[level] ?? 1
  const noun = required === 1 ? 'item' : 'items'
  return `## Host-enforced interrogation gate (GRILL_HOST_GATE)

This session runs the host-enforced interrogation gate at level ${level}: a tool
call that is not on the read-only allowlist is rejected by the host before it
runs until the current user turn contains at least ${required} actually answered
question ${noun} from ask_user_question. A question item counts only when the
user selected or typed a non-empty answer; a skip, an error, a pending result
and prose without the tool do not count. This supersedes the TRIVIAL exception
and the "a follow-up ... act on it" rule above: before the first state-changing
tool call of any user turn, including a continuation, ask through
ask_user_question and wait for the answer. For trivial work and continuations a
single concrete confirmation question is acceptable, but it still counts as one
answer item toward the required total. Use ask_user_question, not prose alone.
If ask_user_question fails with NO_PROVIDER, stop before any state-changing call
and report the questions and plan; the "TRIVIAL continues" environment fallback
above does not apply while this host gate is active. Read-only tools keep
working without a question.`
}

/** Marker that identifies an author-supplied subagent exception in a custom `section`. */
const SUBAGENT_MARKER = 'DELEGATED_CALLER'

/** Marker that identifies an author-supplied environment exception in a custom `section`. */
const NO_HUMAN_MARKER = 'NO_PROVIDER'

/** Upper bound on the model-facing protocol text (default text plus any override). */
const MAX_SECTION_LENGTH = 20_000

/** Config keys this row accepts. */
const CONFIG_KEYS = ['section', 'appendSubagentNote', 'appendEnvironmentNote', 'defaultActive', 'defaultIntensity', 'allowTools']

/**
 * Validate one plugin row config and resolve the effective protocol text.
 *
 * The subagent exception is appended to the default text and to any custom
 * `section`, so overriding the protocol never silently re-enables
 * `ask_user_question` inside a delegated child. An author who already wrote
 * the exception into `section` (it names `DELEGATED_CALLER`) is left alone.
 * The environment exception follows the same rule and is detected by
 * `NO_PROVIDER`.
 *
 * `defaultIntensity` selects the initial level (default `hard`); `allowTools`
 * extends the read-only allowlist used by the host gate. Both the base text
 * and the longest per-Session gate/max addenda must fit the size cap.
 *
 * @param config raw row config.
 * @returns the effective protocol text and the resolved option values.
 * @throws {TypeError} when a typed key has the wrong type.
 * @throws {Error} when the config carries unknown keys.
 * @throws {RangeError} when the effective protocol text exceeds {@link MAX_SECTION_LENGTH}.
 */
export function resolveGrillConfig(config) {
  const raw = isRecord(config) ? config : {}
  const unknown = Object.keys(raw).filter(key => !CONFIG_KEYS.includes(key))
  if (unknown.length > 0) {
    throw new Error(`grill: unknown config key(s) ${unknown.join(', ')} — config is { section, appendSubagentNote, appendEnvironmentNote, defaultActive, defaultIntensity, allowTools }`)
  }
  const section = raw.section
  if (section !== undefined && typeof section !== 'string') {
    throw new TypeError('grill: config.section must be a string')
  }
  if (typeof section === 'string' && section.length > MAX_SECTION_LENGTH) {
    throw new RangeError(`grill: config.section must be at most ${MAX_SECTION_LENGTH} characters, got ${section.length}`)
  }
  const appendSubagentNote = raw.appendSubagentNote
  if (appendSubagentNote !== undefined && typeof appendSubagentNote !== 'boolean') {
    throw new TypeError('grill: config.appendSubagentNote must be a boolean')
  }
  const appendEnvironmentNote = raw.appendEnvironmentNote
  if (appendEnvironmentNote !== undefined && typeof appendEnvironmentNote !== 'boolean') {
    throw new TypeError('grill: config.appendEnvironmentNote must be a boolean')
  }
  const defaultActive = raw.defaultActive
  if (defaultActive !== undefined && typeof defaultActive !== 'boolean') {
    throw new TypeError('grill: config.defaultActive must be a boolean')
  }
  const defaultIntensity = raw.defaultIntensity
  if (defaultIntensity !== undefined && !LEVELS.includes(defaultIntensity)) {
    throw new TypeError(`grill: config.defaultIntensity must be one of ${LEVELS.join(', ')}`)
  }
  const allowTools = raw.allowTools
  if (allowTools !== undefined && (!Array.isArray(allowTools)
    || allowTools.some(tool => typeof tool !== 'string' || tool.trim() === ''))) {
    throw new TypeError('grill: config.allowTools must be an array of non-empty tool names')
  }
  const extraTools = allowTools === undefined ? [] : [...new Set(allowTools.map(tool => tool.trim()))]
  let text = typeof section === 'string' && section.trim() !== '' ? section : DEFAULT_SECTION
  if (appendSubagentNote !== false && !text.includes(SUBAGENT_MARKER)) {
    text = `${text}\n\n${SUBAGENT_NOTE}`
  }
  if (appendEnvironmentNote !== false && !text.includes(NO_HUMAN_MARKER)) {
    text = `${text}\n\n${NO_HUMAN_NOTE}`
  }
  if (text.length > MAX_SECTION_LENGTH) {
    throw new RangeError(`grill: effective protocol text must be at most ${MAX_SECTION_LENGTH} characters, got ${text.length}`)
  }
  // The row has to fit the longest per-Session addenda too, since those are
  // appended when the prompt section is assembled for an active hard/max Session.
  let worst = text
  if (!text.includes(GATE_MARKER)) worst = `${worst}\n\n${hostGateNote('max')}`
  if (!text.includes(MAX_MARKER)) worst = `${worst}\n\n${MAX_NOTE}`
  if (worst.length > MAX_SECTION_LENGTH) {
    throw new RangeError(`grill: effective protocol text with gate addenda must be at most ${MAX_SECTION_LENGTH} characters, got ${worst.length}`)
  }
  return {
    section: text,
    appendSubagentNote: appendSubagentNote !== false,
    appendEnvironmentNote: appendEnvironmentNote !== false,
    defaultActive: defaultActive === true,
    defaultIntensity: defaultIntensity ?? DEFAULT_INTENSITY,
    allowTools: extraTools,
  }
}

/** Stable wire views: identity-stable per (active, level) so unchanged states never publish. */
const VIEWS = Object.freeze(Object.fromEntries(
  [false, true].flatMap(active => LEVELS.map(level => [
    `${String(active)}:${level}`,
    Object.freeze({ active, level }),
  ])),
))

/** Projection key shared by the host unit and the client switch. */
export const GRILL_KEY = 'grill'

/** Command name (without the leading slash). */
export const GRILL_COMMAND = 'grill'

/** Tool whose human answers open the host gate. */
const ASK_TOOL = 'ask_user_question'

/**
 * Parse the command's free-form argument into a boolean, without levels.
 * Kept for callers that only toggle; the command and projection use
 * {@link resolveGrillSetting}.
 * @param value raw command input (the registry includes separator whitespace).
 * @returns the requested state, or undefined for an unrecognized argument.
 */
export function parseGrillArgument(value) {
  const arg = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (arg === '' || arg === 'on' || arg === '1' || arg === 'true') return true
  if (arg === 'off' || arg === '0' || arg === 'false') return false
  return undefined
}

/**
 * Resolve one command argument against the state it is applied to.
 *
 * `/grill toggle` is relative, so the fold must be able to replay it without
 * consulting the world: the target is derived from the state the fold already
 * holds. Resolving it only in the command handler would record `toggle` in the
 * log while the fold silently ignored it, so the switch would appear to work in
 * this process and revert after a restart.
 *
 * @param value raw command input.
 * @param currentActive state the argument applies to.
 * @returns the requested state, or undefined for an unrecognized argument.
 */
export function resolveGrillTarget(value, currentActive) {
  const arg = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (arg === 'toggle') return currentActive !== true
  return parseGrillArgument(value)
}

/**
 * Resolve one `/grill` argument into the complete next state (active + level).
 *
 * `on` / `toggle` keep the current level; a level name turns the mode on at
 * that level. `status` is handled by the command itself and resolves to
 * undefined here.
 *
 * @param value raw command input.
 * @param current effective or folded state the argument applies to.
 * @returns `{ active, level }` or undefined for an unrecognized argument.
 */
export function resolveGrillSetting(value, current = {}) {
  const arg = typeof value === 'string' ? value.trim().toLowerCase() : ''
  const active = isRecord(current) && current.active === true
  const level = isRecord(current) && LEVELS.includes(current.level) ? current.level : DEFAULT_INTENSITY
  if (arg === '' || arg === 'on' || arg === '1' || arg === 'true') return { active: true, level }
  if (arg === 'off' || arg === '0' || arg === 'false') return { active: false, level }
  if (arg === 'toggle') return { active: !active, level }
  if (LEVELS.includes(arg)) return { active: true, level: arg }
  return undefined
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Normalize a missing or invalid level to the default; durable states are validated separately. */
function levelOf(value) {
  return LEVELS.includes(value) ? value : DEFAULT_INTENSITY
}

/** A closed gate with no recorded human answers. */
function emptyGate() {
  return { answered: 0, pending: [] }
}

/** Validate and normalize one folded gate state. */
function parseGateState(value) {
  if (value === undefined || value === null) return emptyGate()
  if (!isRecord(value)
    || !Number.isInteger(value.answered) || value.answered < 0
    || !Array.isArray(value.pending) || value.pending.some(item => typeof item !== 'string')) {
    throw new Error('grill: projection state.gate must be { answered, pending[] }')
  }
  return { answered: value.answered, pending: [...value.pending] }
}

/**
 * Validate one folded state; only `parse` is used by the projection registry.
 */
const stateSchema = {
  parse(value) {
    if (!isRecord(value)) throw new Error('grill: projection state must be an object')
    if (typeof value.active !== 'boolean') throw new Error('grill: projection state.active must be a boolean')
    const level = value.level === undefined ? DEFAULT_INTENSITY : value.level
    if (!LEVELS.includes(level)) throw new Error(`grill: projection state.level must be one of ${LEVELS.join(', ')}`)
    let running = null
    if (value.running !== null && value.running !== undefined) {
      if (!isRecord(value.running)
        || typeof value.running.commandId !== 'string'
        || !isRecord(value.running.wanted)
        || typeof value.running.wanted.active !== 'boolean'
        || !LEVELS.includes(value.running.wanted.level)) {
        throw new Error('grill: projection state.running must be { commandId, wanted: { active, level } } or null')
      }
      running = {
        commandId: value.running.commandId,
        wanted: { active: value.running.wanted.active, level: value.running.wanted.level },
      }
    }
    return { active: value.active, level, running, gate: parseGateState(value.gate) }
  },
}

/** Validate one published view. */
const viewSchema = {
  parse(value) {
    if (!isRecord(value) || typeof value.active !== 'boolean' || !LEVELS.includes(value.level)) {
      throw new Error(`grill: view must be { active: boolean, level: ${LEVELS.join('|')} }`)
    }
    return { active: value.active, level: value.level }
  },
}

/** Join the text blocks of one message, for the question-answer JSON. */
function textOfMessage(message) {
  if (!isRecord(message) || !Array.isArray(message.content)) return ''
  return message.content
    .filter(block => isRecord(block) && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
}

/**
 * Count the question items the human actually answered in one JSON payload.
 *
 * Both the legacy tool result (`{ answers }`) and a timed pending reply
 * (`{ kind: 'answer_to_pending_question', answers }`) carry the same `answers`
 * shape. An item counts only when it has a non-empty selection or custom text;
 * skipped items, pending results and errors count zero.
 */
function countHumanAnswers(text) {
  if (typeof text !== 'string' || text.trim() === '') return 0
  let value
  try {
    value = JSON.parse(text)
  } catch {
    return 0
  }
  if (!isRecord(value) || !Array.isArray(value.answers)) return 0
  return value.answers.filter(answer => isRecord(answer)
    && ((Array.isArray(answer.selected) && answer.selected.length > 0)
      || (typeof answer.custom === 'string' && answer.custom.trim() !== ''))).length
}

/**
 * Log-derived 拷问 state: the last settled `/grill` command wins, plus the
 * per-turn gate state derived from the existing question tool calls and human
 * answers. No custom event type is introduced.
 *
 * A command only changes the state when its paired `command/done` reports
 * success, so an invalid or failed toggle leaves the mode untouched.
 *
 * @param options.defaultActive state for a Session whose log carries no settled
 *   `/grill` command; the configured row uses it to preselect the mode in
 *   environments where nobody can type a command first.
 * @param options.defaultIntensity level selected when the log names none.
 * @returns one projection definition.
 */
export function createGrillProjection({ defaultActive = false, defaultIntensity = DEFAULT_INTENSITY } = {}) {
  const initial = defaultActive === true
  const initialLevel = levelOf(defaultIntensity)
  return {
    key: GRILL_KEY,
    stateVersion: 2,
    stateSchema,
    init: () => ({ active: initial, level: initialLevel, running: null, gate: emptyGate() }),
    apply(state, event) {
      if (event.type === 'command/run' && event.data.name === GRILL_COMMAND) {
        const wanted = resolveGrillSetting(event.data.args, state)
        if (wanted === undefined) return state
        return { ...state, running: { commandId: event.data.commandId, wanted } }
      }
      if (event.type === 'command/done') {
        const running = state.running
        if (running === null || event.data.commandId !== running.commandId) return state
        if (event.data.kind !== 'success') return { ...state, running: null }
        return {
          ...state,
          active: running.wanted.active,
          level: levelOf(running.wanted.level),
          running: null,
        }
      }
      if (event.type === 'turn/start') {
        return { ...state, gate: emptyGate() }
      }
      if (event.type === 'tool/call'
        && event.data.name === ASK_TOOL
        && typeof event.data.callId === 'string'
        && !state.gate.pending.includes(event.data.callId)) {
        return {
          ...state,
          gate: { ...state.gate, pending: [...state.gate.pending, event.data.callId] },
        }
      }
      if (event.type === 'tool/result') {
        const message = event.data.message
        const callId = isRecord(message) ? message.toolCallId : undefined
        if (typeof callId !== 'string' || !state.gate.pending.includes(callId)) return state
        const pending = state.gate.pending.filter(id => id !== callId)
        let answered = state.gate.answered
        if (isRecord(message) && message.isError !== true) {
          answered += countHumanAnswers(textOfMessage(message))
        }
        return { ...state, gate: { answered, pending } }
      }
      if (event.type === 'user/message') {
        const message = event.data
        if (!isRecord(message) || message.source?.kind !== 'user-question-reply') return state
        const answered = countHumanAnswers(textOfMessage(message))
        if (answered === 0) return state
        return {
          ...state,
          gate: { ...state.gate, answered: state.gate.answered + answered },
        }
      }
      return state
    },
    wire: {
      viewSchema,
      // The view is a constant per (active, level), so the registry's Object.is
      // comparison suppresses publication for unrelated events.
      view: state => VIEWS[`${String(state.active)}:${levelOf(state.level)}`],
      // This key is deliberately absent from a Session summary (the sidebar list):
      // `summary: false` is the runtime half of the `SessionProjectionSummaryExcluded`
      // mark a typed consumer would carry on this key in `SessionProjectionMap`.
      // Keep the two in agreement if a type declaration for this key is ever added.
      summary: false,
    },
  }
}

/** Default projection instance (mode off until a command says otherwise). */
export const grillProjection = createGrillProjection()

/**
 * Effective mode state for one Session.
 *
 * The folded projection is the durable source. Two additions sit beside it:
 * an explicit toggle recorded before the fold catches up, and the inherited-on
 * map that carries an active parent into a spawned subagent whose own log holds
 * no `/grill` event.
 *
 * Kept free of Cordis so the inheritance and override rules can be exercised
 * directly; {@link apply} binds the projection handle into it.
 *
 * @param options.defaultActive fallback for a Session with no folded state.
 * @param options.defaultIntensity fallback level for a Session with no folded state.
 * @returns the state view used by the command, the prompt section and the gate.
 */
export function createGrillView({ defaultActive = false, defaultIntensity = DEFAULT_INTENSITY } = {}) {
  const fallbackLevel = levelOf(defaultIntensity)
  /** Sessions whose active parent handed the mode down; no durable event of their own. */
  const inherited = new Map()
  /** State remembered by a just-run command, cleared once the fold agrees. */
  const overrides = new Map()
  let folded = () => undefined

  /** Read and normalize the durable folded state, or undefined when absent. */
  function durableOf(session) {
    let state
    try {
      state = folded(session)
    } catch {
      state = undefined
    }
    if (!isRecord(state) || typeof state.active !== 'boolean') return undefined
    return {
      active: state.active,
      level: levelOf(state.level),
      gate: parseGateState(state.gate),
    }
  }

  /** Effective state, including a just-run override or parent inheritance. */
  function stateOf(session) {
    if (!session) return { active: false, level: fallbackLevel, gate: emptyGate() }
    const id = session.id
    const durable = durableOf(session)
    if (overrides.has(id)) {
      const wanted = overrides.get(id)
      if (durable !== undefined && durable.active === wanted.active && durable.level === wanted.level) {
        overrides.delete(id)
      } else {
        return { active: wanted.active, level: wanted.level, gate: durable?.gate ?? emptyGate() }
      }
    }
    if (inherited.has(id)) {
      return { active: true, level: inherited.get(id), gate: durable?.gate ?? emptyGate() }
    }
    if (durable !== undefined) return durable
    return { active: defaultActive === true, level: fallbackLevel, gate: emptyGate() }
  }

  return {
    /** Attach the projection read; a throwing or absent handle reads as unknown. */
    bind(read) {
      folded = typeof read === 'function' ? read : () => undefined
    },
    /** Effective state for one Session. */
    stateOf,
    /** Whether interrogation mode governs this Session. */
    isActive(session) {
      return stateOf(session).active === true
    },
    /** Effective intensity level for one Session. */
    levelOf(session) {
      return stateOf(session).level
    },
    /** Current host-gate status for one Session. */
    gateOf(session) {
      const state = stateOf(session)
      const required = GATE_MIN_ANSWERS[state.level] ?? 0
      return {
        required,
        answered: state.gate.answered,
        pending: [...state.gate.pending],
        open: required === 0 || state.gate.answered >= required,
      }
    },
    /** Record a just-run command result before its `command/done` reaches the fold. */
    remember(session, setting) {
      if (!session) return
      const current = stateOf(session)
      const next = isRecord(setting)
        ? { active: setting.active === true, level: levelOf(setting.level ?? current.level) }
        : { active: setting === true, level: current.level }
      overrides.set(session.id, next)
      // An explicit choice always outranks inheritance in both directions: a
      // child that inherited ON and is then turned OFF must stay off once the
      // fold agrees, instead of falling back to the inherited value.
      inherited.delete(session.id)
    },
    /** Mark a Session as inheriting an active parent, including its level. */
    inherit(sessionId, level = fallbackLevel) {
      if (typeof sessionId !== 'string' || sessionId === '') return
      inherited.set(sessionId, levelOf(level))
    },
    /** Release per-Session bookkeeping when the Session goes away. */
    forget(sessionId) {
      if (typeof sessionId !== 'string') return
      inherited.delete(sessionId)
      overrides.delete(sessionId)
    },
  }
}

/** Required services: prompt contributions and the per-Session projection table. */
export const inject = ['systemPrompt', 'sessionProjections']

/** Whether a Session is a delegated subagent. */
function isSubagentSession(session) {
  return session?.header?.origin === 'subagent'
}

/**
 * Mount the 拷问 projection, prompt section, `/grill` command and host gate.
 * @param ctx plugin context.
 * @param config optional row config: `{ section?, appendSubagentNote?,
 *   appendEnvironmentNote?, defaultActive?, defaultIntensity?, allowTools? }`.
 *   `section` replaces the default protocol; the two append flags keep the
 *   subagent and no-human exceptions attached to either text; `defaultActive`
 *   starts every Session active; `defaultIntensity` selects the preset level;
 *   `allowTools` extends the read-only allowlist used by the host gate.
 * @returns a promise settling once the projection is registered and consumers are published.
 * @throws when the row config is invalid (see {@link resolveGrillConfig}).
 */
export async function apply(ctx, config) {
  const resolved = resolveGrillConfig(config)
  const sectionText = resolved.section
  const allowTools = new Set([...READ_ONLY_TOOLS, ...resolved.allowTools])
  const view = createGrillView({
    defaultActive: resolved.defaultActive,
    defaultIntensity: resolved.defaultIntensity,
  })

  /** Build the model-facing protocol for one Session, adding gate/max addenda. */
  function protocolFor(session) {
    if (!view.isActive(session)) return ''
    const state = view.stateOf(session)
    if (state.level === 'standard' || isSubagentSession(session)) return sectionText
    let text = sectionText
    if (!text.includes(GATE_MARKER)) text = `${text}\n\n${hostGateNote(state.level)}`
    if (state.level === 'max' && !text.includes(MAX_MARKER)) text = `${text}\n\n${MAX_NOTE}`
    return text
  }

  /**
   * Return the deny decision for a tool call blocked by the host gate, or
   * undefined when the call may proceed.
   */
  function gateDecision(exec) {
    const session = exec?.agent?.session
    if (session === undefined) return undefined
    // Delegated children cannot ask a human; the prompt exception carries
    // questions back to the delegating parent instead of deadlocking here.
    if (isSubagentSession(session)) return undefined
    const state = view.stateOf(session)
    if (state.active !== true) return undefined
    const required = GATE_MIN_ANSWERS[state.level] ?? 0
    if (required === 0) return undefined
    if (allowTools.has(exec.name)) return undefined
    const gate = view.gateOf(session)
    if (gate.answered >= required) return undefined
    const remaining = Math.max(1, required - gate.answered)
    return {
      kind: 'deny',
      reason: `拷问门禁未通过（Grill host gate, level ${state.level}）：本轮还需要 ${remaining} 个被用户实际回答的问题才能调用工具「${exec.name}」。先调用 ask_user_question 向用户提出具体问题并等待回答；不要绕过门禁或改用其他工具。当前轮已计数 ${gate.answered}/${gate.required}。只读工具仍可使用。`,
      info: { name: 'GrillGate', code: 'GRILL_GATE_CLOSED' },
    }
  }

  /**
   * Read an inactive parent's state (active + level) for a spawned subagent.
   *
   * A live parent answers from its own agent; a parent that is not live in this
   * process (resumed elsewhere, or a restart between spawn and creation) is
   * read from its durable projection, so inheritance survives a restart.
   *
   * @param parentId durable parent session id.
   * @returns `{ active, level }` when known, undefined otherwise.
   */
  async function parentState(parentId) {
    const sessions = ctx.get?.('sessions')
    const parent = sessions !== undefined && typeof sessions.get === 'function' ? sessions.get(parentId) : undefined
    if (parent !== undefined) {
      const state = view.stateOf(parent)
      return { active: state.active, level: state.level }
    }
    const query = ctx.get?.('sessionQuery')
    if (query === undefined || typeof query.observeSession !== 'function') return undefined
    let observation
    try {
      observation = await query.observeSession(parentId, { projectionMode: 'all' })
      const value = observation?.projections?.values?.[GRILL_KEY]
      if (isRecord(value) && typeof value.active === 'boolean') {
        return { active: value.active === true, level: levelOf(value.level) }
      }
      return undefined
    } catch {
      return undefined
    } finally {
      try {
        observation?.[Symbol.dispose]?.()
      } catch {
        /* ignore */
      }
    }
  }

  // The command is independent of the projection handle, so register it first;
  // the child fiber activates only when a command registry is composed.
  ctx.inject(['commands'], (commandCtx) => {
    commandCtx.commands.register({
      name: GRILL_COMMAND,
      description: 'Interrogation mode for this conversation (/grill [on|off|status|toggle|standard|hard|max]); hard and max enforce a host gate over state-changing tools',
      input: { hint: '[on|off|status|toggle|standard|hard|max]' },
      handler: ({ agent, rawInput }) => {
        const session = agent?.session
        const state = view.stateOf(session)
        const arg = typeof rawInput === 'string' ? rawInput.trim().toLowerCase() : ''
        if (arg === 'status') {
          if (!state.active) {
            return { kind: 'success', text: 'Interrogation mode is OFF for this conversation: requests are handled normally.' }
          }
          const gate = view.gateOf(session)
          const gateText = gate.required === 0
            ? 'Host gate is off at this level; the prompt protocol still applies.'
            : `Host gate: ${gate.answered}/${gate.required} answered question items in this turn; ${gate.open ? 'open' : 'closed'}.`
          return {
            kind: 'success',
            text: `Interrogation mode is ON for this conversation (level: ${state.level}). ${gateText}`,
          }
        }
        const wanted = resolveGrillSetting(rawInput, state)
        if (wanted === undefined) {
          return { kind: 'error', text: 'Usage: /grill [on|off|status|toggle|standard|hard|max]' }
        }
        view.remember(session, wanted)
        if (!wanted.active) {
          return { kind: 'success', text: 'Interrogation mode off. Requests are handled normally again.' }
        }
        if (wanted.level === 'standard') {
          return {
            kind: 'success',
            text: 'Interrogation mode on at level standard. The prompt protocol applies without the host gate.',
          }
        }
        const required = GATE_MIN_ANSWERS[wanted.level]
        return {
          kind: 'success',
          text: `Interrogation mode on at level ${wanted.level}. The host gate requires ${required} answered question ${required === 1 ? 'item' : 'items'} per user turn before non-read-only tools run.`,
        }
      },
    })
  })

  // Consumers must not publish before the unit is ready: the prompt section
  // reads the folded state on every assembly.
  const handle = await ctx.sessionProjections.register(createGrillProjection({
    defaultActive: resolved.defaultActive,
    defaultIntensity: resolved.defaultIntensity,
  }))
  view.bind(session => handle.stateOf(session))

  // A spawned subagent's log is fresh, so it carries no `/grill` event of its
  // own; without inheritance an active parent would silently hand the task to a
  // child that no longer interrogates. A forked child inherits the parent's
  // event prefix and is already covered by the fold.
  ctx.effect(() => ctx.on('agent/created', ({ agent }) => {
    if (!agent?.session) return
    try {
      const id = agent.session.id
      if (view.isActive(agent.session)) return
      const parentId = agent.session.header?.parentSession
      if (typeof parentId !== 'string' || parentId === '') return
      void parentState(parentId).then((parent) => {
        // An explicit choice made in this process always wins over inheritance.
        if (parent === undefined || parent.active !== true) return
        if (view.isActive(agent.session)) return
        view.inherit(id, parent.level)
      }, () => { /* unreadable parent: keep the child inactive */ })
    } catch {
      /* ignore: an unreadable header must not break agent creation */
    }
  }), 'grill: subagent inheritance')

  ctx.effect(() => ctx.on('agent/disposed', ({ agent }) => {
    view.forget(agent?.session?.id)
  }), 'grill: state release')

  ctx.effect(() => ctx.systemPrompt.section({
    name: 'grill:policy',
    order: ctx.systemPrompt.getSectionOrder('PLAN_POLICY') + 10,
    text: (context) => {
      const agent = context.agent
      if (agent === undefined) return ''
      try {
        return protocolFor(agent.session)
      } catch {
        return ''
      }
    },
  }), 'grill: prompt section')

  // Host-side enforcement: deny non-allowlisted tool calls until this turn has
  // the required number of real human answers. Mounted only when a tools
  // service is composed (headless and Web both have one; minimal embeddings may not).
  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.on('tools/pre-execute', async (exec, next) => {
      const decision = gateDecision(exec)
      if (decision !== undefined) return decision
      return next()
    }, { prepend: true })
  })
}
