# Security

Report a vulnerability privately through "Report a vulnerability" on the repository's Security tab. Do not open a public issue. Only the latest version receives fixes.

## What this package does

- Starts FFmpeg, FFprobe and yt-dlp by full path, without a shell and without the environment of the bot. FFmpeg may only read files and its standard input.
- Never passes text of a member to a program as an option. Links must be on a site the owner allowed.
- Checks every download address: only public hosts, never internal ones, with limits for size and time.
- Runs yt-dlp without configuration files, plugins, cookies or accounts, and refuses protected media.
- Gives each music bot only its own token, over a private channel between the processes.
- Checks on every press who may control the music.
- Deletes downloaded audio when no player needs it.

## What it does not do

- FFmpeg and yt-dlp read data from the internet. Keep both up to date.
- The names of songs and who asked for them are in the database until the player ends, and in the log channel if you set one.
