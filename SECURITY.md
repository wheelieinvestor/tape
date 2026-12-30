# Security

Report suspected credential exposure, unsafe file access or unexpected provider requests through [GitHub private vulnerability reporting](https://github.com/wheelieinvestor/tape/security/advisories/new). If that option is unavailable, open an issue asking the maintainer for a private channel. Omit technical details from the public issue.

Include the affected version or commit, operating system, reproduction steps with invented inputs, and the impact you observed. Never include keys, account IDs, raw responses, chart exports or chat logs containing personal data. Revoke any exposed credential at the provider.

## Running Tape

- Use a trusted local checkout and a trusted chat client. Supply the minimum credentials needed for a request. Keep secrets outside the repository and out of shell arguments.
- The launcher skips automatic dotenv loading. Use environment variables or [named file references](docs/workbench.md#access-and-costs). `TAPE_NO_CONNECTIONS=1` disables file references only.
- Review [chat storage and download approvals](docs/chat.md#privacy-and-cost) before connecting a provider. Read-only requests can expose account information or incur data charges.
- Treat HTML exports like the input data. They contain an executable player and embedded rows. Only open files from sources you trust.
