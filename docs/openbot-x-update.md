# Update OpenBot X on Windows

Use a trusted OpenBot X checkout with Git, Node.js and Bun on Windows x64. Commit the X changes that you want to keep. The update uses Git and local test scripts. It makes no model calls.

## Build from the app

When a new official release is available, use the update action in OpenBot X. Keep the original checkout and local build tools available. The installed copy identifies the source commit and tools to use. The app runs the equivalent of this command with those tool paths in its environment.

```powershell
node scripts/openbot-x-update.mjs --auto v0.96.8 --from 0.96.7-x.2 --source <installed-source-commit>
```

The build needs network access to GitHub, dependencies and the pinned native components. It checks the official tag, fetches the exact commit and merges it into a detached checkout under `%LOCALAPPDATA%\OpenBot X Builds`. Git cannot reuse a recorded conflict resolution. No branch is pushed.

A conflict, a changed database schema or migration, a change to the X updater or loss of a custom file stops the build for review before dependency installation. See `merge.json` in the new build directory. A dirty or different source checkout stops the build before the merge. Exit code 2 means review is necessary. Other failures return 1.

For a clean merge, the script installs locked dependencies, commits with the repository hooks, checks the source and runs the tests. It stages a package only after the smoke test passes and the file hashes match. Keep the new checkout and its Git repository. The next update uses that checkout. The installation starts only with confirmation in OpenBot X.

## Review and stage a release manually

1. Check the release. Replace the example tag and installed X version as necessary.

   ```powershell
   node scripts/openbot-x-update.mjs --check v0.96.7
   ```

   The script gets the tag and its commit from the official OpenBot GitHub repository. It writes a merge report under `.openbot-build`. A conflict gives a nonzero exit code. No checkout or installed application changes in this step.

2. Review the upgrade risks in `.agents/skills/release-upgrade-safety/SKILL.md`. Prepare a separate checkout.

   ```powershell
   node scripts/openbot-x-update.mjs --prepare v0.96.7
   ```

   Open the detached checkout shown in the report. If there are conflicts, the script stops. Resolve each conflict there and keep the X changes. Check the version in `electron-builder.x.yml`. The script sets it to `0.96.7-x.1` only for a clean merge.

   Run `bun install --frozen-lockfile` in that checkout. Review the diff, add release notes and commit the merge. Run `git switch -c desktop-upstream-0.96.7` after the commit to keep it on a new branch. Choose a different branch name if this one exists.

3. From the clean, committed checkout, stage the update.

   ```powershell
   node scripts/openbot-x-update.mjs --stage v0.96.7 --from 0.96.5-x.1
   ```

   The script checks that the release commit is in the branch. It runs the regression checks, prepares the native components, builds X and tests the packaged app. It checks all file hashes again before it publishes `ready.json` in `%LOCALAPPDATA%\Programs\OpenBot X Updates`. A previous package stays in a separate folder. The manifest identifies a local build. Its SHA-256 digest checks file integrity and does not certify a publisher.

4. In OpenBot X, select **Update OpenBot X** when the package is ready. The staging script does not install or push a release.

## Rakitron 0.96.9-x.6

For a manual update from 0.96.9-x.5, the staging script checks that the reviewed x.5 commit is an ancestor of the candidate. It rejects changes to the database schema or migrations since that commit. A merge with a new upstream release still needs the full schema review.

Keep x.6 if you revoke access for all agents on an X Relay account. Version x.5 cannot read a saved account with an empty access list. If you already returned to x.5, open the same profile in x.6 to recover access to the settings. Do not delete the account file or grant access to work around this limitation.
