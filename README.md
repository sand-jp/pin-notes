# pin-notes

[日本語](README.ja.md)

A Claude Code mod with a pane of notes Claude should not forget. There are two notes:

![The pin-notes pane (Japanese)](docs/pane.png)

- **Shared**: reaches every chat. All chats share one
- **This chat**: reaches this chat only

## Note: it adds to what the chat sends
This mod changes what is sent to Claude. Know this before you install it.

- The notes are added to the system prompt as a "Pinned notes" section
- After you change a note, your next message carries the latest notes in full
- That adds tokens to the requests (about the length of the notes; each note holds up to 4,000 characters). With the send setting at "every message", every request carries them
- If you allow "Claude may edit", Claude can rewrite a note, and the rewritten note goes into the requests from then on

## How the notes reach Claude
- At the start of a chat and after a compaction, as the "Pinned notes" section of the system prompt. A change in between leaves that section as it is, so the prompt cache holds
- After a change, the next message carries the latest notes once, marked as replacing the system prompt's copy. That text stays in the conversation, so by default it is not sent every time (see "Send setting")
- When another chat changes the shared note, the next message carries it once too
- While the pane says "Changed since Claude last saw it", Claude has not received the change yet

## Send setting
The button at the bottom of the pane sets how often the notes go beside a message. It is shared by every chat.

- **Once after a change (recommended)**: as above, only the first message after a change
- **Every message after a change, until a compaction**: after a change, every message carries the notes until a compaction renews the system prompt's section. For long chats where the notes may fade
- **Every message (costly)**: every message carries the notes while there are any, using their tokens each time

## Claude's edits
- Each note's button allows or forbids Claude to rewrite it (forbidden at first)
- Only when allowed can Claude rewrite the note with the `edit_notes` tool; when forbidden, the call is refused

## Use
- `/pin-notes`: open or close this chat's pane (it also opens when a chat starts)
- `/pin-notes open` / `/pin-notes close`: open or close the pane in every open chat; new chats follow it
- Enter or the field's Save applies a note. Revert, at the right of the heading, goes back to the saved note. Shift+Enter starts a new line
- The heading buttons fold the notes away
- `/pin-notes expand` / `/pin-notes collapse`: unfold or fold the notes in every open chat at once; new chats follow it

## Install
In Claude Code in a terminal:

```
/plugin install pin-notes --marketplace sand-jp/pin-notes
```

In the desktop app: + beside the prompt → Plugins → Add marketplace, enter `sand-jp/pin-notes` → Add plugin.

## License
MIT. You are free to use, modify and redistribute this; keep the copyright notice and the license text when you redistribute it.

## Use of AI
This mod was made with AI (Claude Code). Most of the code and text was written by the AI, then reviewed and adjusted by the author.
