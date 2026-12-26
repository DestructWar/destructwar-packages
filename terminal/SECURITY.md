# Security

Report a vulnerability privately through "Report a vulnerability" on the repository's Security tab. Do not open a public issue. Only the latest version receives fixes.

## What this package does

- Removes escape codes, control characters and invisible direction marks from every text it shows. A file name or a server answer cannot move the cursor, hide lines or change the title.
- Shows a secret as dots, never prints it, and does not repeat it after the question.
- Sets the terminal back after a cancelled question, an ended input or Ctrl+C.

## What it does not do

- Lines of `live` are written as they are, because they may contain colors. Use `clean`, `fieldLines` or `tableLines` for text from outside.
- A secret stays in the memory of the program that asked for it.
