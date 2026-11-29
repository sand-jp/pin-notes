/** One note: its text and when it last changed (epoch ms; 0 for never). */
export type Note = { text: string; v: number }

/** The shared note as `$.store` keeps it: `allowAi` lets Claude edit it. */
export type SharedNote = Note & { allowAi: boolean }

/** The notes as the system prompt carries them: fixed for a thread, renewed at a compaction. */
export type Snapshot = { shared: string; local: string; isSet: boolean }

/** How often the latest notes go beside a message: once after a change, every message until a compaction, or every message. */
export type SendMode = 'once' | 'untilCompact' | 'always'

/** Which parts of the pane are open. */
export type Open = { shared: boolean; local: boolean }

declare module 'claude-code' {
  interface PluginState {
    'pin-notes': {
      /** This chat's note. */
      local: Shaped<Note>
      /** Whether Claude may edit this chat's note. */
      allowLocal: boolean
      /** The shared note as last read from the store, for drawing. */
      shared: Shaped<SharedNote>
      open: Shaped<Open>
      /** Which notes have typed text not saved yet (the text itself stays out of state). */
      dirty: Shaped<Open>
      snapshot: Shaped<Snapshot>
      /** What Claude has been sent: the signature of the notes and their permissions. */
      delivered: string
      /** The signature of the notes the system prompt carries. */
      snapshotSig: string
      sendMode: SendMode
    }
  }
}
