# Security

Report a vulnerability privately through "Report a vulnerability" on the repository's Security tab. Do not open a public issue. Only the latest version receives fixes.

## What this package does

- Decides the format from the content, not from the name or what a browser said.
- Checks file size and pixels before drawing, so that a small file cannot fill the memory.
- Limits time, images at once and images waiting.
- Refuses SVG unless you allow it, and refuses damaged files.
- Draws every picture again. Anything hidden behind the image data is not copied.
- Removes metadata by default.
- Never replaces a file without `overwrite`.

## What it does not do

- It does not judge what a picture shows.
- A file name from a user is not checked. Give the bytes, or check the name with `@destructwar/security`.
- Pictures are read by libvips and its libraries. Keep `sharp` up to date.
