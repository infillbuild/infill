# Security

## Reporting a vulnerability

Please report it privately, not in a public issue:

- on GitHub: [Report a vulnerability](https://github.com/infillbuild/infill/security/advisories/new), or
- by email to [hello@infill.build](mailto:hello@infill.build), with "Security" in the subject.

Say what you found, how to reproduce it, and what someone could do with it. We'll confirm that we got your report within a few days, tell you what we find, and credit you in the fix if you'd like. There is no bug bounty.

## What we most want to hear about

- reaching another account's projects, files, links or exports
- model code getting out of its sandbox: to the network, to the server, or to another project's worker
- getting around sign-in, or acting as someone else over MCP or OAuth
- anything that exposes the server's secrets or other people's data

## Testing

Test on a server you run yourself (the README's [Development](README.md#development) section), or on infill.build with your own account and your own projects only. Don't access other people's data, and don't run anything meant to slow down or take down infill.build.

Only the latest version is supported: infill.build runs it, and fixes land on `main`.
