# Security

Report a vulnerability privately through "Report a vulnerability" on the repository's Security tab. Do not open a public issue. Only the latest version receives fixes.

## What this package does

- Creates ticket channels that only the member, the support team and the bot can see. Server administrators can always see every channel.
- Checks on every press that the ticket belongs to this server and channel, and that the member may do this.
- Closes a ticket only after its transcript is saved.
- Escapes everything members wrote in a transcript. The page has no scripts and blocks every request.
- Records who opened a transcript, and deletes transcripts after the chosen time.
- Mentions only the member and the support role of the ticket type.

## What it does not do

- Transcripts are stored compressed, not encrypted. Protect the database folder and its backups.
- Backups keep transcripts that have expired since. Delete old backups as well.
