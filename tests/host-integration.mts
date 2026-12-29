/**
 * Integration check for the 拷问 (Grill) host half.
 *
 * Runs a real Harness host context (session log, projections, system prompt,
 * commands, agent loop + scripted LLM adapter) with the plugin mounted, then:
 *  1. folds `/grill on|max|standard|off` through the real command executor,
 *  2. verifies the effective protocol text (including the gate/max addenda) and
 *     its retirement from the admitted system prompt,
 *  3. checks the pure projection fold (level, replay, command safety, gate answers),
 *  4. checks `/grill status|toggle`, the effective-state view and row config,
 *  5. exercises the host `tools/pre-execute` gate with dummy write/read tools,
 *  6. verifies spawned-subagent inheritance and its host-gate exemption.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { defineTool } from '@deepseek-ai/dsh-tools'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import CommandsRuntime from '@deepseek-ai/dsh-commands'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'

// scripts/test.mjs sets both variables; a hand-run copy must export them too.
const CHECKOUT = process.env.DSH_CHECKOUT
const PLUGIN = process.env.DSH_GRILL_PLUGIN
if (CHECKOUT === undefined || PLUGIN === undefined) {
  throw new Error('set DSH_CHECKOUT (a deepseek-harness checkout) and DSH_GRILL_PLUGIN (this package)')
}
const { MockAdapter, textResponse } = await import(
  pathToFileURL(join(CHECKOUT, 'packages/core/agent-loop/tests/mock-adapter.ts')).href
)
const Grill = await import(pathToFileURL(join(PLUGIN, 'index.js')).href)

const MARKER = 'Interrogation mode (拷问)'
const GATE_HEADING = '## Host-enforced interrogation gate'
const MAX_HEADING = '## Maximum intensity'

function waitForIdle(ctx, agent) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { dispose(); reject(new Error('agent did not go idle')) }, 10_000)
    const dispose = ctx.on('agent/status', ({ agent: subject, status }) => {
      if (subject !== agent || status !== 'idle') return
      clearTimeout(timer)
      dispose()
      resolve()
    })
  })
}

/**
 * Effective `grill:policy` section text for one request. Harness 0.3 admits
 * prompt changes as later system messages (retirements included), so the first
 * system message is not the current protocol once a level or toggle changed.
 */
function protocolText(request) {
  let effective = ''
  for (const message of request.messages) {
    if (message.role !== 'system') continue
    for (const section of message.source?.sections ?? []) {
      if (section.name !== 'grill:policy') continue
      effective = section.contentIndex === undefined ? '' : (message.content[section.contentIndex]?.text ?? '')
    }
  }
  return effective
}

function unfold(state, event) {
  return Grill.grillProjection.apply(state, event)
}

async function mountContext(adapterRequests, config) {
  const own = new Context()
  await own.plugin(LlmRuntime)
  await own.plugin(SessionStore)
  await own.plugin(PersistedSessionDataService)
  await own.plugin(SessionProjectionRegistry)
  await own.plugin(SystemPrompt, { personaPrefix: 'stable base' })
  await own.plugin(ToolRuntime)
  await own.plugin(NativeToolRegistry)
  await own.plugin(AgentRegistry)
  await own.plugin(CommandsRuntime)
  await own.plugin(AgentLoop, {})
  await own.plugin(Grill, config)
  const adapter = new MockAdapter(Array.from({ length: adapterRequests }, () => textResponse('ok')))
  own.llm.registerAdapter(['mock'], adapter)
  return { ctx: own, adapter }
}

function dummyTool(name, onCall) {
  return defineTool({
    name,
    host: 'independent',
    description: `grill gate test tool ${name}`,
    parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute() {
      onCall()
      return 'ok'
    },
  })
}

function answeredReply(callId, selected) {
  return createUserMessage({
    source: { kind: 'user-question-reply', callId, outcome: 'answered' },
    content: [{
      type: 'text',
      text: JSON.stringify({
        kind: 'answer_to_pending_question',
        tool: 'ask_user_question',
        callId,
        answers: [{ id: 'q1', selected: [selected] }],
      }),
    }],
  })
}

const { ctx, adapter } = await mountContext(8)
const signal = new AbortController().signal
const { agent } = await ctx.agents.create({
  sessionId: SessionId('grill-test'),
  agentOptions: { provider: 'mock', model: 'mock' },
})

// 0. default state: off at the default hard level, no prompt section
assert.deepEqual(ctx.sessionProjections.snapshot(agent.session).values.grill, { active: false, level: 'hard' })

// 1. /grill on commits through the real command path, keeping the default level
const on = await ctx.commands.execute(agent, '/grill on', [], signal)
assert.equal(on?.result.kind, 'success', 'on command succeeds')
assert.deepEqual(ctx.sessionProjections.snapshot(agent.session).values.grill, { active: true, level: 'hard' })

// 2. the next model request carries the hard protocol plus the host-gate addendum
agent.followup(createUserMessage({ content: [{ type: 'text', text: '整理一下这个需求' }], source: { kind: 'user' } }))
await waitForIdle(ctx, agent)
let prompt = protocolText(adapter.requests[0])
assert.ok(prompt.includes(MARKER), 'active session system prompt carries the protocol')
assert.ok(prompt.includes('ask_user_question'), 'protocol names the question tool')
assert.ok(prompt.includes('BLOCKING'), 'protocol classifies findings')
assert.ok(prompt.includes('hard grilling'), 'default protocol is the hardened version')
assert.ok(prompt.includes('Premise check'), 'non-trivial plan requires a premise check')
assert.ok(prompt.includes('strongest objection'), 'non-trivial plan requires the strongest objection')
assert.ok(prompt.includes('Assumptions I am proceeding on'), 'non-blocking defaults are listed as assumptions')
assert.ok(prompt.includes('DELEGATED_CALLER'), 'protocol carries the subagent exception')
assert.ok(prompt.includes(GATE_HEADING), 'hard prompt carries the host-gate addendum')
assert.ok(prompt.includes('at level hard'), 'gate addendum names the active level')
assert.ok(!prompt.includes(MAX_HEADING), 'hard prompt does not carry the max addendum')

// 3. /grill max switches the level; the effective protocol gains the max addendum
const max = await ctx.commands.execute(agent, '/grill max', [], signal)
assert.equal(max?.result.kind, 'success')
assert.deepEqual(ctx.sessionProjections.snapshot(agent.session).values.grill, { active: true, level: 'max' })
agent.followup(createUserMessage({ content: [{ type: 'text', text: '继续' }], source: { kind: 'user' } }))
await waitForIdle(ctx, agent)
prompt = protocolText(adapter.requests[1])
assert.ok(prompt.includes(GATE_HEADING), 'max prompt keeps the host-gate addendum')
assert.ok(prompt.includes('at level max'), 'gate addendum names the max level')
assert.ok(prompt.includes(MAX_HEADING), 'max prompt carries the max addendum')

// 4. /grill standard drops both addenda; the base protocol still applies
const standard = await ctx.commands.execute(agent, '/grill standard', [], signal)
assert.equal(standard?.result.kind, 'success')
assert.deepEqual(ctx.sessionProjections.snapshot(agent.session).values.grill, { active: true, level: 'standard' })
agent.followup(createUserMessage({ content: [{ type: 'text', text: '继续' }], source: { kind: 'user' } }))
await waitForIdle(ctx, agent)
prompt = protocolText(adapter.requests[2])
assert.ok(prompt.includes(MARKER), 'standard still uses the base protocol')
assert.ok(!prompt.includes(GATE_HEADING), 'standard has no host-gate addendum')
assert.ok(!prompt.includes(MAX_HEADING), 'standard has no max addendum')

// 5. /grill off retires the section from later requests
const off = await ctx.commands.execute(agent, '/grill off', [], signal)
assert.equal(off?.result.kind, 'success')
assert.deepEqual(ctx.sessionProjections.snapshot(agent.session).values.grill, { active: false, level: 'standard' })
agent.followup(createUserMessage({ content: [{ type: 'text', text: '继续' }], source: { kind: 'user' } }))
await waitForIdle(ctx, agent)
assert.equal(protocolText(adapter.requests[3]), '', 'inactive session has no protocol text')

// 6. an unrecognized argument is an error and leaves the mode untouched
const bad = await ctx.commands.execute(agent, '/grill perhaps', [], signal)
assert.equal(bad?.result.kind, 'error')
assert.deepEqual(ctx.sessionProjections.snapshot(agent.session).values.grill, { active: false, level: 'standard' })

// 7. pure fold: replay semantics, level changes, command safety
const init = Grill.grillProjection.init()
assert.deepEqual(init, { active: false, level: 'hard', running: null, gate: { answered: 0, pending: [] } })
const ran = unfold(init, {
  type: 'command/run', data: { commandId: 'c1', name: 'grill', args: ' on' },
})
assert.deepEqual(ran, {
  active: false,
  level: 'hard',
  running: { commandId: 'c1', wanted: { active: true, level: 'hard' } },
  gate: { answered: 0, pending: [] },
})
const done = unfold(ran, { type: 'command/done', data: { commandId: 'c1', kind: 'success' } })
assert.deepEqual(done, { active: true, level: 'hard', running: null, gate: { answered: 0, pending: [] } })
const failed = unfold(ran, { type: 'command/done', data: { commandId: 'c1', kind: 'error' } })
assert.deepEqual(failed, { active: false, level: 'hard', running: null, gate: { answered: 0, pending: [] } })
const unrelated = unfold(done, { type: 'turn/end', data: { turn: 1, reason: 'completed' } })
assert.equal(unrelated, done, 'irrelevant events keep the state reference')
const maxRun = unfold(done, { type: 'command/run', data: { commandId: 'c2', name: 'grill', args: ' max' } })
const maxDone = unfold(maxRun, { type: 'command/done', data: { commandId: 'c2', kind: 'success' } })
assert.equal(maxDone.active, true)
assert.equal(maxDone.level, 'max', 'the max argument selects the max level')
const toggleRun = unfold(maxDone, { type: 'command/run', data: { commandId: 'c3', name: 'grill', args: ' toggle' } })
const toggleDone = unfold(toggleRun, { type: 'command/done', data: { commandId: 'c3', kind: 'success' } })
assert.equal(toggleDone.active, false, 'toggle flips active')
assert.equal(toggleDone.level, 'max', 'toggle keeps the level')
assert.deepEqual(Grill.resolveGrillSetting(' max', { active: false, level: 'hard' }), { active: true, level: 'max' })
assert.deepEqual(Grill.resolveGrillSetting('toggle', { active: true, level: 'max' }), { active: false, level: 'max' })
assert.equal(Grill.resolveGrillSetting('status', {}), undefined)
assert.equal(Grill.grillProjection.wire.view(init), Grill.grillProjection.wire.view(init), 'stable wire view')
assert.deepEqual(Grill.grillProjection.wire.view(init), { active: false, level: 'hard' })
assert.deepEqual(Grill.grillProjection.wire.view(done), { active: true, level: 'hard' })
assert.notEqual(Grill.grillProjection.wire.view(done), Grill.grillProjection.wire.view(init), 'level and active have distinct views')
assert.deepEqual(Grill.parseGrillArgument(' OFF '), false)
assert.equal(Grill.parseGrillArgument('maybe'), undefined)

// 8. gate fold: only non-empty human answers count; turns reset the count
let gate = init
gate = unfold(gate, { type: 'turn/start', data: { turn: 1 } })
const asked = (callId) => ({
  type: 'tool/call',
  data: { turn: 1, step: 1, callId, name: 'ask_user_question', arguments: '{}' },
})
const resulted = (callId, payload, isError = false) => ({
  type: 'tool/result',
  data: {
    turn: 1,
    step: 1,
    message: { role: 'tool', toolCallId: callId, isError, content: [{ type: 'text', text: payload }] },
  },
})
gate = unfold(gate, asked('q1'))
gate = unfold(gate, resulted('q1', JSON.stringify({ answers: [{ id: 'a', selected: ['x'] }] })))
assert.equal(gate.gate.answered, 1, 'a non-empty selected answer is counted')
gate = unfold(gate, asked('q2'))
gate = unfold(gate, resulted('q2', JSON.stringify({ answers: [{ id: 'a', selected: [], custom: '   ' }] })))
assert.equal(gate.gate.answered, 1, 'a skipped answer is not counted')
gate = unfold(gate, asked('q3'))
gate = unfold(gate, resulted('q3', '{}', true))
assert.equal(gate.gate.answered, 1, 'an error result is not counted')
gate = unfold(gate, asked('q4'))
gate = unfold(gate, resulted('q4', JSON.stringify({ pending: true })))
assert.equal(gate.gate.answered, 1, 'a pending timed result is not counted')
gate = unfold(gate, {
  type: 'user/message',
  data: {
    role: 'user',
    source: { kind: 'user-question-reply', callId: 'q4', outcome: 'answered' },
    content: [{
      type: 'text',
      text: JSON.stringify({
        kind: 'answer_to_pending_question',
        tool: 'ask_user_question',
        callId: 'q4',
        answers: [{ id: 'a', selected: ['y'] }],
      }),
    }],
  },
})
assert.equal(gate.gate.answered, 2, 'a timed pending reply with a non-empty answer is counted')
gate = unfold(gate, { type: 'turn/start', data: { turn: 2 } })
assert.deepEqual(gate.gate, { answered: 0, pending: [] }, 'a new turn resets the gate')

// 9. status and toggle: the same command surface every non-Web environment uses.
const onAgain = await ctx.commands.execute(agent, '/grill on', [], signal)
assert.equal(onAgain?.result.kind, 'success')
const statusOn = await ctx.commands.execute(agent, '/grill status', [], signal)
assert.equal(statusOn?.result.kind, 'success')
assert.match(statusOn.result.text, /Interrogation mode is ON/u)
assert.match(statusOn.result.text, /level: standard/u, 'status reports the retained level')
const toggled = await ctx.commands.execute(agent, '/grill toggle', [], signal)
assert.equal(toggled?.result.kind, 'success')
assert.deepEqual(ctx.sessionProjections.snapshot(agent.session).values.grill, { active: false, level: 'standard' }, 'toggle flips active and keeps the level')
const statusOff = await ctx.commands.execute(agent, '/grill status', [], signal)
assert.match(statusOff.result.text, /Interrogation mode is OFF/u)

// 10. effective-state view: inheritance (including level), explicit-over precedence, configured default
const view = Grill.createGrillView({})
let durable = { active: false, level: 'hard', gate: { answered: 0, pending: [] } }
view.bind(() => durable)
assert.equal(view.isActive({ id: 'child' }), false, 'a fresh child starts inactive')
view.inherit('child', 'max')
assert.equal(view.isActive({ id: 'child' }), true, 'a spawned child inherits an active parent')
assert.equal(view.levelOf({ id: 'child' }), 'max', 'a spawned child inherits the parent level')
view.remember({ id: 'child' }, false)
assert.equal(view.isActive({ id: 'child' }), false, 'an explicit off outranks inheritance')
assert.equal(view.isActive({ id: 'child' }), false, 'and it stays off once the fold agrees')
durable = { active: true, level: 'max', gate: { answered: 2, pending: [] } }
assert.equal(view.isActive({ id: 'parent' }), true, 'the durable fold is authoritative')
assert.equal(view.levelOf({ id: 'parent' }), 'max', 'the durable level is authoritative')
assert.deepEqual(view.gateOf({ id: 'parent' }), { required: 2, answered: 2, pending: [], open: true })
durable = { active: true, level: 'hard', gate: { answered: 0, pending: [] } }
assert.deepEqual(view.gateOf({ id: 'parent' }), { required: 1, answered: 0, pending: [], open: false })
durable = { active: true, level: 'standard', gate: { answered: 0, pending: [] } }
assert.deepEqual(view.gateOf({ id: 'parent' }), { required: 0, answered: 0, pending: [], open: true })
const defaultOn = Grill.createGrillView({ defaultActive: true, defaultIntensity: 'standard' })
assert.equal(defaultOn.isActive({ id: 'fresh' }), true, 'defaultActive preselects the mode')
assert.equal(defaultOn.levelOf({ id: 'fresh' }), 'standard', 'defaultIntensity preselects the level')
assert.deepEqual(Grill.createGrillProjection({ defaultActive: true }).init(), { active: true, level: 'hard', running: null, gate: { answered: 0, pending: [] } })
assert.deepEqual(Grill.createGrillProjection({ defaultIntensity: 'max' }).init(), { active: false, level: 'max', running: null, gate: { answered: 0, pending: [] } })

// 11. row config: invalid values fail loud, exceptions survive a custom section.
const builtIn = Grill.resolveGrillConfig({})
assert.ok(builtIn.section.includes(MARKER), 'default protocol text stays in place')
assert.ok(builtIn.section.includes('DELEGATED_CALLER'), 'default protocol carries the subagent exception')
assert.ok(builtIn.section.includes('Ask the hardest questions first'), 'default protocol asks the hardest questions first')
assert.ok(builtIn.section.includes('stop and put the blocking question'), 'subagent exception stops on blocking findings')
assert.ok(builtIn.section.includes('A missing answer is not permission'), 'no-human fallback stops non-trivial work')
assert.equal(builtIn.appendSubagentNote, true)
assert.equal(builtIn.appendEnvironmentNote, true)
assert.equal(builtIn.defaultActive, false, 'the mode stays off by default')
assert.equal(builtIn.defaultIntensity, 'hard', 'hard is the default intensity')
assert.deepEqual(builtIn.allowTools, [], 'no extra tools are allowlisted by default')
const custom = Grill.resolveGrillConfig({ section: 'custom protocol' })
assert.ok(custom.section.startsWith('custom protocol'), 'custom section replaces the default text')
assert.ok(custom.section.includes('DELEGATED_CALLER'), 'custom section still carries the subagent exception')
assert.equal(Grill.resolveGrillConfig({ section: '   ' }).section, builtIn.section, 'blank section falls back to the default')
const bare = Grill.resolveGrillConfig({ section: 'custom', appendSubagentNote: false, appendEnvironmentNote: false })
assert.equal(bare.section, 'custom', 'both appended exceptions can be opted out')
assert.equal(Grill.resolveGrillConfig({ section: 'custom', appendSubagentNote: false }).section.includes('Environment fallback'), true,
  'opting out of the subagent exception keeps the environment one')
assert.ok(builtIn.section.includes('NO_PROVIDER'), 'default protocol carries the no-human environment exception')
assert.ok(!Grill.resolveGrillConfig({ appendEnvironmentNote: false }).section.includes('NO_PROVIDER'),
  'the environment exception can be opted out')
const envOwn = Grill.resolveGrillConfig({ section: 'custom NO_PROVIDER text' })
assert.ok(!envOwn.section.includes('Environment fallback'), 'an author-supplied environment exception is not duplicated')
assert.ok(envOwn.section.includes('DELEGATED_CALLER'), 'the subagent exception is still appended')
assert.equal(Grill.resolveGrillConfig({ defaultIntensity: 'max' }).defaultIntensity, 'max')
assert.deepEqual(Grill.resolveGrillConfig({ allowTools: [' my_tool ', 'my_tool'] }).allowTools, ['my_tool'])
const marked = Grill.resolveGrillConfig({ section: 'custom GRILL_HOST_GATE GRILL_MAX_INTENSITY', appendSubagentNote: false, appendEnvironmentNote: false })
assert.equal(marked.section, 'custom GRILL_HOST_GATE GRILL_MAX_INTENSITY', 'caller-owned addendum markers suppress duplicate addenda')
assert.throws(() => Grill.resolveGrillConfig({ section: 42 }), TypeError, 'non-string section is rejected')
assert.throws(() => Grill.resolveGrillConfig({ defaultActive: 'yes' }), TypeError, 'non-boolean defaultActive is rejected')
assert.throws(() => Grill.resolveGrillConfig({ defaultIntensity: 'extreme' }), TypeError, 'unknown intensity is rejected')
assert.throws(() => Grill.resolveGrillConfig({ allowTools: 'read' }), TypeError, 'non-array allowTools is rejected')
assert.throws(() => Grill.resolveGrillConfig({ allowTools: ['read', ''] }), TypeError, 'blank allowTools entries are rejected')
assert.throws(() => Grill.resolveGrillConfig({ appendEnvironmentNote: 1 }), TypeError, 'non-boolean appendEnvironmentNote is rejected')
assert.throws(() => Grill.resolveGrillConfig({ section: '', bogus: true }), /unknown config key/u, 'unknown keys are rejected')
assert.throws(() => Grill.resolveGrillConfig({ section: 'x'.repeat(20_001) }), RangeError, 'oversized section is rejected')
assert.throws(() => Grill.resolveGrillConfig({ section: 'x'.repeat(20_000), appendSubagentNote: false, appendEnvironmentNote: false }),
  RangeError, 'the longest gate/max addenda must fit the protocol cap too')

// 12. a spawned subagent inherits an active parent's level, gets the base
//     protocol, and is exempt from the host gate.
const parentOn = await ctx.commands.execute(agent, '/grill max', [], signal)
assert.equal(parentOn?.result.kind, 'success')
const { agent: child } = await ctx.agents.create({
  sessionId: SessionId('grill-child'),
  agentOptions: { provider: 'mock', model: 'mock' },
  meta: { parentSession: agent.session.id, origin: 'subagent' },
})
await new Promise(resolve => setTimeout(resolve, 100))
child.followup(createUserMessage({ content: [{ type: 'text', text: '子任务' }], source: { kind: 'user' } }))
await waitForIdle(ctx, child)
const childPrompt = protocolText(adapter.requests[adapter.requests.length - 1])
assert.ok(childPrompt.includes(MARKER), 'a spawned subagent inherits interrogation mode from its parent')
assert.ok(!childPrompt.includes(GATE_HEADING), 'a subagent does not receive the host-gate addendum')
assert.ok(!childPrompt.includes(MAX_HEADING), 'a subagent does not receive the max addendum')

// 13. host gate through the real tools/pre-execute waterfall.
let editRuns = 0
let readRuns = 0
let writeRuns = 0
ctx.tools.register(dummyTool('edit', () => { editRuns += 1 }))
ctx.tools.register(dummyTool('read', () => { readRuns += 1 }))
ctx.tools.register(dummyTool('mcp__demo__write', () => { writeRuns += 1 }))
let nextCall = 0
async function callTool(target, targetCtx, name) {
  const batch = await targetCtx.tools.execute({
    calls: [{ type: 'tool-call', id: `gate-${nextCall++}`, name, arguments: '{}' }],
    signal,
    agent: target,
  })
  return batch.results[0].result
}

const { agent: gateAgent } = await ctx.agents.create({
  sessionId: SessionId('grill-gate'),
  agentOptions: { provider: 'mock', model: 'mock' },
})
await ctx.commands.execute(gateAgent, '/grill hard', [], signal)
gateAgent.session.append('turn/start', { turn: 1 })
let blocked = await callTool(gateAgent, ctx, 'edit')
assert.equal(blocked.isError, true, 'the hard gate denies a state-changing call before an answered question')
assert.equal(blocked.error?.info?.code, 'GRILL_GATE_CLOSED', 'the denial carries the structured gate code')
assert.ok(blocked.content?.[0]?.text?.includes('ask_user_question'), 'the denial tells the model to ask first')
assert.equal(editRuns, 0, 'the denied tool body never ran')
const allowedRead = await callTool(gateAgent, ctx, 'read')
assert.equal(allowedRead.isError, false, 'allowlisted read-only tools pass a closed gate')
assert.equal(readRuns, 1)
const blockedMcp = await callTool(gateAgent, ctx, 'mcp__demo__write')
assert.equal(blockedMcp.isError, true, 'tools outside the allowlist are gated by default')
assert.equal(writeRuns, 0)
gateAgent.session.append('user/message', answeredReply('gate-q1', 'yes'), { surfaceOp: 'append' })
const allowedEdit = await callTool(gateAgent, ctx, 'edit')
assert.equal(allowedEdit.isError, false, 'one answered question opens the hard gate')
assert.equal(editRuns, 1)

// max needs two answered items per turn.
await ctx.commands.execute(gateAgent, '/grill max', [], signal)
gateAgent.session.append('turn/start', { turn: 2 })
blocked = await callTool(gateAgent, ctx, 'edit')
assert.equal(blocked.isError, true, 'a new turn closes the max gate')
gateAgent.session.append('user/message', answeredReply('gate-q2', 'a'), { surfaceOp: 'append' })
blocked = await callTool(gateAgent, ctx, 'edit')
assert.equal(blocked.isError, true, 'max still needs a second answered item')
gateAgent.session.append('user/message', answeredReply('gate-q3', 'b'), { surfaceOp: 'append' })
const maxEdit = await callTool(gateAgent, ctx, 'edit')
assert.equal(maxEdit.isError, false, 'two answered items open the max gate')

// standard and off do not enforce the host gate.
await ctx.commands.execute(gateAgent, '/grill standard', [], signal)
gateAgent.session.append('turn/start', { turn: 3 })
const standardEdit = await callTool(gateAgent, ctx, 'edit')
assert.equal(standardEdit.isError, false, 'standard leaves the host gate off')
await ctx.commands.execute(gateAgent, '/grill off', [], signal)
gateAgent.session.append('turn/start', { turn: 4 })
const offEdit = await callTool(gateAgent, ctx, 'edit')
assert.equal(offEdit.isError, false, 'an off session is not gated')

// Delegated children cannot ask; the host gate must not deadlock them.
const { agent: gateChild } = await ctx.agents.create({
  sessionId: SessionId('grill-gate-child'),
  agentOptions: { provider: 'mock', model: 'mock' },
  meta: { parentSession: gateAgent.session.id, origin: 'subagent' },
})
await ctx.commands.execute(gateChild, '/grill max', [], signal)
gateChild.session.append('turn/start', { turn: 1 })
const childEdit = await callTool(gateChild, ctx, 'edit')
assert.equal(childEdit.isError, false, 'a delegated subagent is exempt from the host gate')

// 14. allowTools extends the read-only allowlist for a configured instance.
const extra = await mountContext(4, { allowTools: ['write'] })
try {
  let writeRunsHere = 0
  extra.ctx.tools.register(dummyTool('write', () => { writeRunsHere += 1 }))
  const { agent: extraAgent } = await extra.ctx.agents.create({
    sessionId: SessionId('grill-allow'),
    agentOptions: { provider: 'mock', model: 'mock' },
  })
  await extra.ctx.commands.execute(extraAgent, '/grill hard', [], signal)
  extraAgent.session.append('turn/start', { turn: 1 })
  const allowedByConfig = await callTool(extraAgent, extra.ctx, 'write')
  assert.equal(allowedByConfig.isError, false, 'allowTools lets a configured tool through a closed gate')
  assert.equal(writeRunsHere, 1)
} finally {
  await extra.ctx.dispose?.()
}

await ctx.dispose?.()
console.log('GRILL_HOST_INTEGRATION_OK')
