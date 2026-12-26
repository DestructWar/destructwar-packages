# Security

Report a vulnerability privately through "Report a vulnerability" on the repository's Security tab. Do not open a public issue. Only the latest version receives fixes.

| Protection | Where |
| --- | --- |
| Messages notify nobody unless you list who to notify | `message`, option `notify` |
| Member text cannot create formatting, links or mentions | `plain`. Call it for every value you did not write yourself. |
| Payloads are checked against Discord's documented limits before sending | `message` |
| Emoji IDs come only from Discord | `IconSet.sync` |

This package draws interfaces. It does not decide who may press a button. Check permissions again on every interaction, because a custom ID can be sent by any member who sees the message.
