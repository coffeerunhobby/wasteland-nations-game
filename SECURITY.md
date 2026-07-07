# Security Policy

## Reporting a vulnerability

Please report security vulnerabilities **privately** — do not open a public issue.

Use GitHub's private vulnerability reporting: on the repository's **Security** tab, choose
**Report a vulnerability**. This opens a private advisory visible only to the maintainers.

Please include:

- a description of the issue and its impact,
- steps to reproduce (a proof of concept if you have one),
- the affected version/commit, and any suggested fix.

## What to expect

- We aim to acknowledge a report within a few days.
- We'll work with you on a fix and coordinate a disclosure timeline.
- With your consent, we're happy to credit you once a fix ships.

## Scope

This project is pre-1.0 and under active development. The most valuable reports concern the server
API (`server/`), authentication and session handling, the shared rules library (`shared/`), and
anything that lets a client forge game state the server should own.

## Supported versions

Only the latest default branch is supported. There are no maintained release branches yet.
