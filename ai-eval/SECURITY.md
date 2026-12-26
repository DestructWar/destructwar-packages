# Security

Report a vulnerability privately through "Report a vulnerability" on the repository's Security tab. Do not open a public issue. Only the latest version receives fixes.

`code` scoring runs programs that a model wrote. It is off by default. The program runs in its own process without your environment variables, and with the permission model of Node.js it cannot read other files or start programs. Time and memory are limited. **This is not a sandbox:** the program can use the network. Run models you do not trust in a container without network.

Reports contain the answers of the model. The package itself uses no network.
