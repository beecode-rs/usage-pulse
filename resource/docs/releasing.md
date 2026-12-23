# Releasing

Releases are tag-driven. From `main` (after merging what you want to ship):

```bash
pnpm release-fix   # or release-feature / release-breaking
```

That bumps `package.json`, commits, tags `v<version>`, and pushes. GitHub Actions then runs the quality gate (typecheck, lint, contract tests), builds the macOS and Linux installers — failing if the tag does not match the package version — and publishes them to the [Releases](https://github.com/beecode-rs/usage-pulse/releases) page with auto-generated notes. The workflow can also be run manually ("Run workflow") as a dry run that builds everything without creating a release.

## macOS build runner

The macOS job runs on the organization's self-hosted Mac (label `beecode-mac`),
shared by the `beecode-rs` apps. Start it before releasing and stop it with
`Ctrl+C` once the runs finish:

```bash
cd ~/actions-runner && ./run.sh
```

It runs one job at a time. While it is offline the job stays queued (GitHub
cancels it after 24 hours). To build without the Mac, run the workflow manually
and pick a hosted label in the `mac_runner` input; tag pushes always use
`beecode-mac`.
