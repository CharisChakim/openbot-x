<p align="center">
  <img src="docs/assets/rakitron-logo.svg" alt="Rakitron kite logo" width="156" height="156">
</p>

# Rakitron

**A local-first AI workspace for building software, from idea to execution.**

Rakitron (formerly OpenBot X) is an independently maintained, noncommercial fork of [OpenBot](https://github.com/openbot-hub/openbot). It brings the original multi-agent workspace together with a product-building workflow inspired by Undagi, our earlier planning tool.

## What we're building

- **AI workspace:** coordinate multiple agents, providers, and project conversations in one desktop environment.
- **Project Studio:** shape a product idea into a plan, PRD, feature specifications, acceptance criteria, and engineering tasks for coding agents. This workflow is part of the local desktop candidate and is not yet published on this branch.
- **Local-first operation:** prioritize personal control of project data, with provider connections governed by their respective terms.
- **Selective upstream updates:** review and adapt new OpenBot changes while maintaining Rakitron's distinct identity and workflow.

## Project status

The Windows desktop candidate, based on OpenBot 0.96.9 (Rakitron 0.96.9-x.2), is currently undergoing local validation. The public main branch still contains earlier OpenBot X source. This README describes the direction of the project, not a claim that the new candidate is publicly released.

Check [Rakitron Releases](https://github.com/CharisChakim/rakitron/releases) for published assets. Historical OpenBot X test builds remain listed under their original names. Upstream OpenBot binaries are not Rakitron builds.

## Development and reference

Rakitron retains the OpenBot foundation, including its Electron-based desktop workspace and provider integrations. See the [original OpenBot repository and documentation](https://github.com/openbot-hub/openbot) for the upstream architecture, setup and development instructions. Rakitron-specific installation and development instructions will be published with the corresponding validated build.

## Security

Agents can have substantial access to local files, commands, and network resources. Run only agents and tasks you trust, review the provider's terms, and keep backups. See [SECURITY.md](SECURITY.md) and [PRIVACY.md](PRIVACY.md) for the inherited security and privacy guidance.

## License and attribution

Rakitron is a customized derivative of [OpenBot](https://github.com/openbot-hub/openbot) by Synthetify Labs. Copyright 2026 Synthetify Labs spółka z ograniczoną odpowiedzialnością. The original copyright, [PolyForm Noncommercial License 1.0.0](LICENSE), and [third-party notices](NOTICE) remain intact. Use, modification, and distribution are subject to the applicable license terms.

Rakitron is maintained independently and is not the official OpenBot project or endorsed by its maintainers. The Undagi-inspired planning workflow is a distinct extension developed for this project.
