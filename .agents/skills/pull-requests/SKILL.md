---
name: pull-requests
description: How to open, keep current and follow a pull request in this repository through review and CI. Use when opening a pull request, when a review comment, Codex finding or CI result arrives, or when asked to check or babysit one.
---

The rules that hold everywhere (drafts only, Summary only, never merge or force push
without being told) are in `AGENTS.md`, "Ask first, always" and "Pull requests". This is
how to carry them out.

## Opening one

- Open it as a **draft**, with a **Summary** section only: what changed and why. Say so
  when it changes shared code or behavior, and name any puzzle it leaves out.
- Keep the title and description current with every push, describing all the commits.
- Stack it on another open pull request's branch when it depends on that work: branch from
  it, and set the base to that branch rather than `main`.
- Subscribe to its activity where the environment can, and follow it with those events
  rather than polling.

## CI

- Read results for the head commit: `gh api repos/ahernsean/x-cube/commits/<sha>/check-runs`.
- A push cancels CI still running on the previous commit. A result for a commit that is no
  longer the head says nothing about the pull request: don't report it or mention it.
- Fix what fails (see the `browser-tests` skill). A failure that isn't the pull request's
  gets a comment saying why, with the evidence.

## Review threads

- Treat each finding, from Codex, Claude or a person, as a claim to check: reproduce it,
  then fix it with a test, or answer with the evidence that it's wrong.
- Answer in the thread itself:
  `gh api -X POST repos/ahernsean/x-cube/pulls/<n>/comments/<id>/replies -f body=...`.
- Resolve the thread once it is addressed:
  `gh api -X POST repos/ahernsean/x-cube/pulls/<n>/ccr/comments/<id>/resolve`.
- Mark the pull request ready for review only when the owner says so; that also starts the
  Codex review.
