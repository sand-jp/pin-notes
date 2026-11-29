import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Note, Open, SendMode, SharedNote, Snapshot } from '../types'

const PANE = 'pin-notes'
const TOOL = 'edit_notes'
const TOOL_NAME = 'mcp__pin-notes__edit_notes'
const SECTION_ID = 'pin-notes:notes'
// each note's longest text: the notes ride every request, so they stay short
export const MAX_CHARS = 4000

export type Lang = 'ja' | 'en'
type Target = 'shared' | 'local'

const TEXTS = {
  ja: {
    title: 'ピン留めメモ',
    openedAll: '全チャットでパネルを開いた(新しいチャットも開く)',
    closedAll: '全チャットでパネルを閉じた(新しいチャットも閉じたまま)',
    shared: '共通',
    local: 'このチャット',
    allowOn: 'AIの編集: 許可',
    allowOff: 'AIの編集: 禁止',
    placeholder: '忘れてほしくないこと',
    save: '保存',
    revert: '戻す',
    unsaved: '未保存の変更あり(Enter か入力欄の保存で適用、戻すで取り消し)',
    chars: (n: number) => `${n} / ${MAX_CHARS}`,
    tooLong: (n: number) => `長すぎる(${n} 字)。${MAX_CHARS} 字までにした`,
    pending: '未送信の変更あり(次の送信で AI に届く)',
    sendModes: { once: '送信: 変更後に1回(推奨)', untilCompact: '送信: 変更後は要約まで毎回', always: '送信: 毎回(高消費)' } as Record<SendMode, string>,
    hint: 'Enter か入力欄の保存で適用。改行は Shift+Enter',
    saved: '保存した',
    description: 'ピン留めメモのパネルを開閉する(open / close で全チャットのパネルを開閉、expand / collapse でメモ欄を展開 / 折りたたみ)',
    expanded: '全チャットのメモ欄を展開した',
    collapsed: '全チャットのメモ欄を折りたたんだ',
    opened: 'ピン留めメモを開いた',
    closed: 'ピン留めメモを閉じた',
    notOpened: (why: string) => `開けなかった: ${why}`,
  },
  en: {
    title: 'Pinned notes',
    openedAll: 'Opened the pane in every chat (new chats open it too)',
    closedAll: 'Closed the pane in every chat (new chats keep it closed)',
    shared: 'Shared',
    local: 'This chat',
    allowOn: 'Claude may edit',
    allowOff: 'Claude may not edit',
    placeholder: 'What Claude should not forget',
    save: 'Save',
    revert: 'Revert',
    unsaved: "Unsaved changes (Enter or the field's Save applies them; Revert drops them)",
    chars: (n: number) => `${n} / ${MAX_CHARS}`,
    tooLong: (n: number) => `Too long (${n} characters): cut to ${MAX_CHARS}`,
    pending: 'Changed since Claude last saw it (sent with your next message)',
    sendModes: { once: 'Send: once after a change (recommended)', untilCompact: 'Send: every message after a change, until a compaction', always: 'Send: every message (costly)' } as Record<SendMode, string>,
    hint: "Enter or the field's Save applies the note. Shift+Enter starts a new line",
    saved: 'Saved',
    description: 'Open or close the pinned notes (open / close: the pane in every chat; expand / collapse: the notes in every chat)',
    expanded: 'Unfolded the notes in every chat',
    collapsed: 'Folded the notes in every chat',
    opened: 'Opened the pinned notes',
    closed: 'Closed the pinned notes',
    notOpened: (why: string) => `Could not open: ${why}`,
  },
} as const

let T: (typeof TEXTS)[Lang] = TEXTS.ja
export function setLanguage(lang: Lang): void {
  T = TEXTS[lang]
}

/** Claude Code's `language` setting, else the system locale: Japanese or English. */
export function pickLanguage(setting: unknown, locale: string | undefined): Lang {
  if (typeof setting === 'string' && setting.trim() !== '') return /^(ja|japanese|日本)/i.test(setting.trim()) ? 'ja' : 'en'
  return locale !== undefined && /^ja/i.test(locale) ? 'ja' : 'en'
}

async function detectLanguage($: EngineInterface): Promise<Lang> {
  let setting: unknown
  try {
    setting = await $.settings.read({ key: 'language' })
  } catch {}
  let locale: string | undefined
  try {
    locale = Intl.DateTimeFormat().resolvedOptions().locale
  } catch {}
  return pickLanguage(setting, locale)
}

const EMPTY: Note = { text: '', v: 0 }
const local = atom({ plugin: 'pin-notes', key: 'local' } as const, EMPTY, { shape: 'note-1' })
const allowLocal = atom({ plugin: 'pin-notes', key: 'allowLocal' } as const, false)
const shared = atom({ plugin: 'pin-notes', key: 'shared' } as const, { ...EMPTY, allowAi: false } as SharedNote, { shape: 'shared-1' })
const open = atom({ plugin: 'pin-notes', key: 'open' } as const, { shared: true, local: true } as Open, { shape: 'open-1' })
const snapshot = atom({ plugin: 'pin-notes', key: 'snapshot' } as const, { shared: '', local: '', isSet: false } as Snapshot, { shape: 'snapshot-1' })
const dirty = atom({ plugin: 'pin-notes', key: 'dirty' } as const, { shared: false, local: false } as Open, { shape: 'dirty-1' })

// The text being typed, kept out of $.state: a state write redraws the pane,
// and a redraw on every key makes the field flicker. Only `dirty` flips redraw.
const typing: Record<Target, string | null> = { shared: null, local: null }
const delivered = atom({ plugin: 'pin-notes', key: 'delivered' } as const, '')
// the signature of the notes the system prompt carries (renewed at a compaction)
const snapshotSig = atom({ plugin: 'pin-notes', key: 'snapshotSig' } as const, '')
const sendMode = atom({ plugin: 'pin-notes', key: 'sendMode' } as const, 'once' as SendMode)

const STORE_PREFS = 'prefs'
const SEND_MODES: SendMode[] = ['once', 'untilCompact', 'always']

/**
 * Whether the latest notes go beside this message. `once`: after a change, once.
 * `untilCompact`: after a change, every message until a compaction renews the
 * system prompt's copy. `always`: every message that has notes.
 */
export function shouldAttach(mode: SendMode, sig: string, sent: string, inPrompt: string, hasText: boolean): boolean {
  if (sig !== sent) return true
  if (mode === 'untilCompact') return sig !== inPrompt
  if (mode === 'always') return hasText
  return false
}

async function pullPrefs($: EngineInterface): Promise<void> {
  let v: unknown
  try {
    v = await $.store.get(STORE_PREFS)
  } catch {}
  const mode = (v as { sendMode?: unknown } | null)?.sendMode
  if (SEND_MODES.includes(mode as SendMode) && mode !== (await read($, sendMode))) await update($, sendMode, () => mode as SendMode)
}

async function nextSendMode($: EngineInterface): Promise<void> {
  const current = await read($, sendMode)
  const mode = SEND_MODES[(SEND_MODES.indexOf(current) + 1) % SEND_MODES.length]!
  await update($, sendMode, () => mode)
  try {
    await $.store.set(STORE_PREFS, { sendMode: mode })
  } catch {}
}

const STORE_SHARED = 'shared'

function isShared(v: unknown): v is SharedNote {
  const n = v as SharedNote
  return typeof v === 'object' && v !== null && typeof n.text === 'string' && typeof n.v === 'number' && typeof n.allowAi === 'boolean'
}

/** The shared note from the store, mirrored into this chat's state for drawing. */
async function pullShared($: EngineInterface): Promise<SharedNote> {
  let saved: unknown
  try {
    saved = await $.store.get(STORE_SHARED)
  } catch {}
  const current = await read($, shared)
  if (isShared(saved) && (saved.v !== current.v || saved.allowAi !== current.allowAi || saved.text !== current.text)) {
    await update($, shared, () => ({ ...saved }))
    return saved
  }
  return current
}

async function pushShared($: EngineInterface, note: SharedNote): Promise<void> {
  await update($, shared, () => note)
  try {
    await $.store.set(STORE_SHARED, note)
  } catch {}
}

/** What Claude has seen, as one string: a change to either note or permission changes it. */
export function signature(s: SharedNote, l: Note, allowL: boolean): string {
  // the texts' hashes too: two saves in one millisecond keep the same `v`
  return `${s.v}:${hash(s.text)}|${s.allowAi ? 1 : 0}|${l.v}:${hash(l.text)}|${allowL ? 1 : 0}`
}

/** A short hash of a text (FNV-1a, 32 bits), to tell two texts apart. */
export function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(36)
}

const STORE_FOLD = 'fold'
// when this chat last took the folding every chat was told (module state: a reload takes it again)
let foldTakenAt = -1

/** The folding a `/pin-notes expand|collapse` set for every chat, taken once per change. */
async function pullFold($: EngineInterface): Promise<void> {
  let v: unknown
  try {
    v = await $.store.get(STORE_FOLD)
  } catch {}
  const f = v as { isOpen?: unknown; at?: unknown } | null
  if (typeof f?.isOpen !== 'boolean' || typeof f.at !== 'number' || f.at <= foldTakenAt) return
  foldTakenAt = f.at
  const isOpen = f.isOpen
  await update($, open, () => ({ shared: isOpen, local: isOpen }))
}

async function setFoldEverywhere($: EngineInterface, isOpen: boolean): Promise<void> {
  try {
    await $.store.set(STORE_FOLD, { isOpen, at: await $.clock.now() })
  } catch {}
  await pullFold($)
  await update($, open, () => ({ shared: isOpen, local: isOpen }))
}

async function currentSignature($: EngineInterface): Promise<string> {
  return signature(await pullShared($), await read($, local), await read($, allowLocal))
}

/** The system prompt's section, from the notes as they stood when the thread began or last compacted. */
export function sectionText(snap: Pick<Snapshot, 'shared' | 'local'>): string | null {
  if (snap.shared.trim() === '' && snap.local.trim() === '') return null
  const parts = [
    '# Pinned notes',
    'The person pinned these notes for you to keep in mind throughout the conversation. ' +
      'A newer version may arrive later as a <pin-notes> block in a message: that version replaces this one.',
  ]
  if (snap.shared.trim() !== '') parts.push('## Shared by every chat', snap.shared.trim())
  if (snap.local.trim() !== '') parts.push('## This chat', snap.local.trim())
  return parts.join('\n\n')
}

/** The latest notes, sent once beside a message after they changed. */
export function updateText(s: SharedNote, l: Note, allowL: boolean): string {
  const body = (text: string) => (text.trim() === '' ? '(empty)' : text.trim())
  const may = (allow: boolean) => (allow ? `you may edit it with ${TOOL_NAME}` : 'you may not edit it')
  return [
    '<pin-notes>',
    "The pinned notes' latest version. It replaces the one in the system prompt and any earlier <pin-notes> block.",
    `## Shared by every chat (${may(s.allowAi)})`,
    body(s.text),
    `## This chat (${may(allowL)})`,
    body(l.text),
    '</pin-notes>',
  ].join('\n')
}

/** Renews the system prompt's notes (the engine sends them at a new thread or after a compaction): Claude is up to date. */
async function renewSnapshot($: EngineInterface): Promise<void> {
  const s = await pullShared($)
  const l = await read($, local)
  await update($, snapshot, () => ({ shared: s.text, local: l.text, isSet: true }))
  const sig = signature(s, l, await read($, allowLocal))
  await update($, delivered, () => sig)
  await update($, snapshotSig, () => sig)
}

export function clip(text: string): string {
  return text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) : text
}

async function save($: EngineInterface, target: Target, text: string): Promise<void> {
  const now = await $.clock.now()
  if (text.length > MAX_CHARS) $.ui.toast(T.tooLong(text.length))
  const clipped = clip(text)
  if (target === 'shared') {
    const s = await pullShared($)
    await pushShared($, { ...s, text: clipped, v: now })
  } else {
    await update($, local, () => ({ text: clipped, v: now }))
  }
}

async function setAllow($: EngineInterface, target: Target, allow: boolean): Promise<void> {
  if (target === 'shared') {
    const s = await pullShared($)
    await pushShared($, { ...s, allowAi: allow })
  } else {
    await update($, allowLocal, () => allow)
  }
}

/** Keeps the typed text; redraws only when the note turns unsaved or saved. */
async function typed($: EngineInterface, target: Target, text: string, saved: string): Promise<void> {
  typing[target] = text
  const isDirty = text !== saved
  if ((await read($, dirty))[target] !== isDirty) await update($, dirty, d => ({ ...d, [target]: isDirty }))
}

/** Forgets the typed text: the field shows the saved note again. */
async function dropTyped($: EngineInterface, target: Target): Promise<void> {
  typing[target] = null
  await update($, dirty, d => ({ ...d, [target]: false }))
}

/** Saves the text and forgets what was typed. */
async function saveTyped($: EngineInterface, target: Target, text: string): Promise<void> {
  await save($, target, text)
  await dropTyped($, target)
}

// --- the pane in every chat: `/pin-notes open|close` sets it for every chat, new ones too ---
const STORE_PANE = 'pane'
// when this chat last took the setting (module state: a reload takes it again)
let paneTakenAt = -1

/** The pane setting every chat was told, if any. */
async function savedPane($: EngineInterface): Promise<{ isOpen: boolean; at: number } | null> {
  let v: unknown
  try {
    v = await $.store.get(STORE_PANE)
  } catch {}
  const p = v as { isOpen?: unknown; at?: unknown } | null | undefined
  return typeof p?.isOpen === 'boolean' && typeof p.at === 'number' ? { isOpen: p.isOpen, at: p.at } : null
}

/** Opens or closes this chat's pane when the setting for every chat changed since this chat last looked. */
async function followPane($: EngineInterface): Promise<void> {
  const p = await savedPane($)
  if (!p || p.at <= paneTakenAt) return
  paneTakenAt = p.at
  const isOpen = (await $.ui.panes()).some(pane => pane.id === PANE)
  if (p.isOpen && !isOpen) await $.ui.open({ id: PANE, title: T.title })
  if (!p.isOpen && isOpen) await $.ui.close({ id: PANE })
}

async function setPaneEverywhere($: EngineInterface, isOpen: boolean): Promise<string> {
  try {
    await $.store.set(STORE_PANE, { isOpen, at: await $.clock.now() })
  } catch {}
  paneTakenAt = -1
  await followPane($)
  return isOpen ? T.openedAll : T.closedAll
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    setLanguage(await detectLanguage($))
    await $.command.register({ name: 'pin-notes', description: T.description, argumentHint: '[open|close|expand|collapse]' })
    await $.tool.register({
      name: TOOL,
      description:
        'Replace one of the notes the person pinned for you (see "Pinned notes" in the system prompt). ' +
        '`target` is "shared" (every chat) or "local" (this chat); `text` is the whole new note. ' +
        `Only when the person allowed editing that note; at most ${MAX_CHARS} characters.`,
      inputSchema: {
        type: 'object',
        properties: {
          target: { type: 'string', enum: ['shared', 'local'] },
          text: { type: 'string' },
        },
        required: ['target', 'text'],
      },
    })
    if (!(await read($, snapshot)).isSet) await renewSnapshot($)
    // the typed text lives in the module and a reload loses it: no note is unsaved now
    await update($, dirty, () => ({ shared: false, local: false }))
    // another chat may change the shared note: the pane follows it
    await pullPrefs($)
    await pullFold($)
    $.clock.every(20_000, async () => {
      await pullPrefs($)
      await pullFold($)
      await pullShared($)
      await followPane($)
    })
    const pane = await savedPane($)
    if (pane) paneTakenAt = pane.at
    if (e.isInteractive && (pane ? pane.isOpen : true)) void $.ui.open({ id: PANE, title: T.title })
    return next(e)
  })

  on('command.run', { command: 'pin-notes' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'open' || arg === 'close') return { text: await setPaneEverywhere($, arg === 'open') }
    if (arg === 'expand' || arg === 'collapse') {
      await setFoldEverywhere($, arg === 'expand')
      return { text: arg === 'expand' ? T.expanded : T.collapsed }
    }
    if ((await $.ui.panes()).some(pane => pane.id === PANE)) {
      await $.ui.close({ id: PANE })
      return { text: T.closed }
    }
    const opened = await $.ui.open({ id: PANE, title: T.title })
    return { text: opened.isPlaced ? T.opened : T.notOpened(opened.reason) }
  })

  // The section is fixed for a thread: the engine sends a changed answer only
  // at a new thread or a compaction, so the snapshot changes only then too.
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    const text = sectionText(await read($, snapshot))
    if (text === null) return composed
    return { sections: [...composed.sections.filter(s => s.id !== SECTION_ID), { id: SECTION_ID, text, scope: 'session' as const }] }
  })

  on('session.compact', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && done.messages !== undefined) await renewSnapshot($)
    return done
  }).catch(($, e, next) => next(e))

  // After a change, the latest notes go once beside the next message; the
  // conversation keeps that block until a compaction renews the section.
  on('prompt.submit', async ($, e, next) => {
    if (e.command !== undefined) return next(e)
    const s = await pullShared($)
    const l = await read($, local)
    const allowL = await read($, allowLocal)
    const sig = signature(s, l, allowL)
    const hasText = s.text.trim() !== '' || l.text.trim() !== ''
    if (!shouldAttach(await read($, sendMode), sig, await read($, delivered), await read($, snapshotSig), hasText)) return next(e)
    const entered = await next({ ...e, context: [...(e.context ?? []), updateText(s, l, allowL)] })
    if (!('drop' in entered && entered.drop !== undefined)) await update($, delivered, () => sig)
    return entered
  }).catch(($, e, next) => next(e))

  on('tool.run', { tool: TOOL_NAME }, async ($, e) => {
    const input = e as unknown as { target?: unknown; text?: unknown }
    const target = input.target
    if ((target !== 'shared' && target !== 'local') || typeof input.text !== 'string') {
      return { deny: 'target must be "shared" or "local", and text a string' }
    }
    const allowed = target === 'shared' ? (await pullShared($)).allowAi : await read($, allowLocal)
    if (!allowed) return { deny: `The person has not allowed you to edit the ${target === 'shared' ? 'shared' : "this chat's"} note.` }
    if (input.text.length > MAX_CHARS) return { deny: `Too long: ${input.text.length} characters, at most ${MAX_CHARS}.` }
    await save($, target, input.text)
    // the call and its result stay in the conversation: Claude has seen this version
    const sig = await currentSignature($)
    await update($, delivered, () => sig)
    return { result: `Saved the ${target} note (${input.text.length} characters).` }
  }).catch(() => ({ deny: 'The notes could not be saved.' }))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const isOpen = await read($, open)
    const s = await read($, shared)
    const l = await read($, local)
    const allowL = await read($, allowLocal)
    const isPending = signature(s, l, allowL) !== (await read($, delivered))
    const mode = await read($, sendMode)
    const unsaved = await read($, dirty)
    const rows = Math.max(3, Math.min(10, Math.floor(((e.props.scroll?.bodyRows ?? 20) - 8) / 2)))

    const part = (target: Target, label: string, note: Note, allow: boolean) => {
      const isShown = isOpen[target]
      const isDirty = unsaved[target]
      const text = typing[target] ?? note.text
      return (
        <Box flexDirection="column">
          <Box flexDirection="row" gap={1} alignItems="center">
            <Button key={`open-${target}`} plain onPress={() => update($, open, o => ({ ...o, [target]: !o[target] }))}>
              {isShown ? '▼' : '▶'} {label}
            </Button>
            <Button key={`allow-${target}`} label={allow ? T.allowOn : T.allowOff} variant={allow ? 'primary' : undefined} onPress={() => setAllow($, target, !allow)} />
            {/* the field's own Enter button saves; Revert sits at the right, away from the permission */}
            {isShown && (
              <Box flexGrow={1} flexDirection="row" justifyContent="flex-end" gap={1} alignItems="center">
                <Text dimColor>{T.chars(text.length)}</Text>
                <Button key={`revert-${target}`} label={T.revert} variant={isDirty ? 'primary' : undefined} onPress={() => dropTyped($, target)} />
              </Box>
            )}
          </Box>
          {isShown && (
            <Box flexDirection="column">
              <Input key={`note-${target}`} rows={rows} value={text} placeholder={T.placeholder} submitLabel={T.save} onInput={value => typed($, target, value, note.text)} onSubmit={value => saveTyped($, target, value)} />
              {isDirty && <Text color="yellow">{T.unsaved}</Text>}
            </Box>
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap={1}>
        {part('shared', T.shared, s, s.allowAi)}
        {part('local', T.local, l, allowL)}
        {isPending ? <Text color="yellow">{T.pending}</Text> : <Text dimColor>{T.hint}</Text>}
        <Box>
          <Button key="send-mode" label={T.sendModes[mode]} onPress={() => nextSendMode($)} />
        </Box>
      </Box>
    )
  })
}
