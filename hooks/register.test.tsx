import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { clip, MAX_CHARS, sectionText, shouldAttach, signature, updateText } from './register'

const PANE = {
  plugin: 'pin-notes',
  component: 'Pane',
  requestId: 'pin-notes',
  props: {
    title: 'ピン留めメモ',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

function chat(on: On, store: Map<string, unknown>, now: { t: number }) {
  on('command.register', () => ({ value: { command: 'pin-notes' } }))
  on('tool.register', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('settings.read', () => ({ value: { language: 'japanese' } }))
  on('clock.now', () => ({ value: now.t }))
  on('clock.every', () => ({ value: undefined }))
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'hi', scope: 'shared' }] }))
  on('prompt.submit', (_, e) => ({ text: e.text, context: e.context }))
}

const submit = (text: string) => ({ text, wait: false, origin: { kind: 'user' } }) as never

test('the section and the update block', () => {
  expect(sectionText({ shared: ' ', local: '' })).toBe(null)
  const text = sectionText({ shared: 'use pnpm', local: '' })!
  expect(text).toContain('## Shared by every chat\n\nuse pnpm')
  expect(text).not.toContain('## This chat')
  const block = updateText({ text: 'a', v: 1, allowAi: true }, { text: '', v: 0 }, false)
  expect(block).toContain('mcp__pin-notes__edit_notes')
  expect(block).toContain('## This chat (you may not edit it)\n(empty)')
  expect(signature({ text: '', v: 1, allowAi: false }, { text: '', v: 2 }, true)).toMatch(/^1:\w+\|0\|2:\w+\|1$/)
  expect(clip('x'.repeat(MAX_CHARS + 5)).length).toBe(MAX_CHARS)
})

test('a note goes in the system prompt at the start, and only a change goes beside a message, once', async ($, on) => {
  const store = new Map<string, unknown>([['shared', { text: 'use pnpm', v: 5, allowAi: false }]])
  const now = { t: 1000 }
  chat(on, store, now)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const composed = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: [], tools: [], outputStyle: null, traits: [] } as never)
  expect(composed.sections.map(s => s.id)).toEqual(['intro', 'pin-notes:notes'])
  expect(composed.sections[1]!.text).toContain('use pnpm')

  // nothing changed: nothing beside the message
  expect((await $.prompt.submit(submit('hello'))).context).toBe(undefined)

  // this chat's note changes in the pane
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'note-local', text: 'branch: feat-x', kind: 'change' })
  expect((await ui.find({ type: 'Text', text: /未保存/ }))?.text).toContain('未保存の変更あり')
  await ui.input({ key: 'note-local', text: 'branch: feat-x' })
  expect((await ui.find({ type: 'Text', text: /未送信/ }))?.text).toContain('未送信の変更あり')
  await ui.unmount()

  const first = await $.prompt.submit(submit('next'))
  expect(first.context?.[0]).toContain('branch: feat-x')
  expect((await $.prompt.submit(submit('again'))).context).toBe(undefined)

  // the section stays as the thread began, until a compaction
  const later = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: [], tools: [], outputStyle: null, traits: [] } as never)
  expect(later.sections[1]!.text).not.toContain('feat-x')
})

test('another chat changes the shared note: sent once', async ($, on) => {
  const store = new Map<string, unknown>([['shared', { text: 'a', v: 5, allowAi: false }]])
  chat(on, store, { t: 1000 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  store.set('shared', { text: 'b', v: 9, allowAi: false })
  expect((await $.prompt.submit(submit('x'))).context?.[0]).toContain('\nb\n')
  expect((await $.prompt.submit(submit('y'))).context).toBe(undefined)
})

test('Claude edits a note only when allowed', async ($, on) => {
  const store = new Map<string, unknown>()
  chat(on, store, { t: 1000 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const call = () => $.tool.run({ tool: 'mcp__pin-notes__edit_notes', target: 'shared', text: 'new' } as never)
  expect('deny' in (await call())).toBe(true)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'allow-shared' })
  await ui.unmount()
  // the permission changed: the next message says so once
  expect((await $.prompt.submit(submit('x'))).context?.[0]).toContain('you may edit it')

  const done = await call()
  expect('deny' in done).toBe(false)
  expect((store.get('shared') as { text: string }).text).toBe('new')
  // Claude made the change: nothing to send
  expect((await $.prompt.submit(submit('y'))).context).toBe(undefined)
})

test('typing marks the note unsaved; Revert drops it; Enter saves', async ($, on) => {
  const store = new Map<string, unknown>()
  chat(on, store, { t: 1000 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.input({ key: 'note-shared', text: 'draft', kind: 'change' })
  expect(store.get('shared')).toBe(undefined)
  await ui.press({ key: 'revert-shared' })
  expect(await ui.find({ type: 'Text', text: /未保存/ })).toBe(undefined)
  await ui.input({ key: 'note-shared', text: 'kept' })
  expect((store.get('shared') as { text: string }).text).toBe('kept')
  expect(await ui.find({ type: 'Text', text: /未保存/ })).toBe(undefined)
  expect(String((await ui.find({ key: 'allow-shared' }))?.props.label)).toContain('禁止')
  await ui.unmount()
})

test('how often the notes go beside a message', () => {
  // once: only after a change
  expect(shouldAttach('once', 'b', 'a', 'a', true)).toBe(true)
  expect(shouldAttach('once', 'b', 'b', 'a', true)).toBe(false)
  // until a compaction: while the system prompt's copy is older
  expect(shouldAttach('untilCompact', 'b', 'b', 'a', true)).toBe(true)
  expect(shouldAttach('untilCompact', 'b', 'b', 'b', true)).toBe(false)
  // always: every message with notes
  expect(shouldAttach('always', 'b', 'b', 'b', true)).toBe(true)
  expect(shouldAttach('always', 'b', 'b', 'b', false)).toBe(false)
})

test('the send setting: a button that cycles, kept for every chat', async ($, on) => {
  const store = new Map<string, unknown>()
  chat(on, store, { t: 1000 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(String((await ui.find({ key: 'send-mode' }))?.props.label)).toContain('1回')
  await ui.press({ key: 'send-mode' })
  expect(store.get('prefs')).toEqual({ sendMode: 'untilCompact' })
  await ui.press({ key: 'send-mode' })
  await ui.input({ key: 'note-local', text: 'x' })
  // every message carries the notes now
  expect((await $.prompt.submit(submit('a'))).context?.[0]).toContain('<pin-notes>')
  expect((await $.prompt.submit(submit('b'))).context?.[0]).toContain('<pin-notes>')
  await ui.unmount()
})

test('expand / collapse: every chat follows, new chats too', async ($, on) => {
  const store = new Map<string, unknown>()
  chat(on, store, { t: 1000 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ran = await $.command.run({ command: 'pin-notes', args: 'collapse' } as never)
  expect((ran as { text?: string }).text).toContain('折りたたんだ')
  expect(store.get('fold')).toEqual({ isOpen: false, at: 1000 })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ key: 'note-shared' })).toBe(undefined)
  await ui.unmount()
})

test('a change within one millisecond still changes the signature', () => {
  const s = { text: 'a', v: 5, allowAi: false }
  const l = { text: '', v: 0 }
  expect(signature(s, l, false)).not.toBe(signature({ ...s, text: 'b' }, l, false))
})

test('open / close: the pane in every chat, new chats too', async ($, on) => {
  const store = new Map<string, unknown>()
  chat(on, store, { t: 2000 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ran = await $.command.run({ command: 'pin-notes', args: 'close' } as never)
  expect((ran as { text?: string }).text).toContain('閉じた')
  expect(store.get('pane')).toEqual({ isOpen: false, at: 2000 })
})
