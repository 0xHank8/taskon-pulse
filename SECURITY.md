# Security Policy

## Supported version

Only the latest commit on the default branch is supported.

## Reporting a vulnerability

Do not publish credentials, private URLs, screenshots, customer campaign data, or proof-of-concept attacks in a public issue.

Report the problem privately to the repository owner and include:

- affected route or component;
- expected and actual behavior;
- minimum reproduction steps;
- whether credentials or personal data may have been exposed.

Rotate any potentially exposed credential immediately. Deleting it from the current file is not sufficient if it appeared in Git history, logs, screenshots, archives, or deployment output.

## Secret handling

- Keep `.env`, `.dev.vars`, Firebase credentials, Browser Rendering tokens, Sites access tokens, and session encryption keys out of Git.
- Use encrypted deployment secrets.
- Keep production D1/R2 exports and evidence images outside the source repository.
- Use a fresh repository or rewrite history before publishing a previously private project.
