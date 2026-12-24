# Install This OpenCode Fork

This guide shows how to install the current fork from source, run it in development mode, and optionally install a locally built `opencode` binary on your machine.

Use this path when you want the fork's latest `enterprise-policy` branch, not the latest public package from npm, Homebrew, or the official install URL.

## What you need

- Git
- Bun 1.3 or newer. This repo currently declares `bun@1.3.14` in `package.json`.
- macOS, Linux, or Windows on a supported target:
  - macOS: `darwin-arm64`, `darwin-x64`
  - Linux: `linux-arm64`, `linux-x64`, plus musl variants for Alpine-style systems
  - Windows: `windows-arm64`, `windows-x64`

The source build uses Bun workspaces. The npm package flow works only after the fork publishes both the npm meta package and the platform-specific binary packages that `packages/opencode/script/postinstall.mjs` expects.

## Pick the install path

Use one of these paths:

- Source checkout: best for testing the latest `enterprise-policy` branch before publishing a release.
- GitHub release install: best when `GreenHatx/opencode` has release archives such as `opencode-private-darwin-arm64.zip`.
- Private npm install: best for managed rollout after publishing `opencode-private-ai` or a scoped package such as `@turktelekom/opencode`.
- Local binary install: best when you already built or received a single `opencode` binary.

## Install from a fork GitHub release

If the fork has published release archives, run the branch installer and point it at the fork release naming:

```bash
curl -fsSL https://raw.githubusercontent.com/GreenHatx/opencode/enterprise-policy/install | \
  OPENCODE_RELEASE_REPO=GreenHatx/opencode \
  OPENCODE_RELEASE_PREFIX=opencode-private \
  bash
```

Install a specific version:

```bash
curl -fsSL https://raw.githubusercontent.com/GreenHatx/opencode/enterprise-policy/install | \
  OPENCODE_RELEASE_REPO=GreenHatx/opencode \
  OPENCODE_RELEASE_PREFIX=opencode-private \
  bash -s -- --version 1.17.11
```

The installer detects your OS and CPU, downloads the matching archive, installs `opencode` to `$HOME/.opencode/bin/opencode`, and adds that directory to your shell config unless you pass `--no-modify-path`.

## Install from private npm

After the private package is published:

```bash
npm install -g opencode-private-ai
opencode --version
```

Use the helper when the package name, version, or registry differs:

```bash
./install-npm --package opencode-private-ai --version 1.17.11
./install-npm --package @turktelekom/opencode --registry https://npm.pkg.github.com
```

The npm package keeps the CLI command name as `opencode`. End users need Node/npm. Bun is needed only on the build or publish machine.

## Clone the fork

```bash
git clone https://github.com/GreenHatx/opencode.git
cd opencode
git checkout enterprise-policy
git pull --ff-only origin enterprise-policy
```

If you already have a checkout, update it instead:

```bash
cd /path/to/opencode
git checkout enterprise-policy
git pull --ff-only origin enterprise-policy
```

## Install dependencies

Run this from the repository root:

```bash
bun install
```

This installs the workspace dependencies and runs the root `postinstall` script. The postinstall step calls `bun run --cwd packages/core fix-node-pty`.

## Run from source

For normal local development, use the root `dev` script:

```bash
bun dev --help
```

Run OpenCode in a target project directory:

```bash
bun dev /path/to/project
```

Run it against the OpenCode repo itself:

```bash
bun dev .
```

The `bun dev` command is the source checkout equivalent of the installed `opencode` command. These pairs should behave the same:

```bash
bun dev --help
opencode --help

bun dev serve
opencode serve

bun dev web
opencode web

bun dev /path/to/project
opencode /path/to/project
```

## Build a local binary

Build a standalone binary for your current platform:

```bash
./packages/opencode/script/build.ts --single
```

The build script:

- builds the web UI unless you pass `--skip-embed-web-ui`
- compiles the `packages/opencode/src/index.ts` entry point
- writes the binary under `packages/opencode/dist/opencode-<platform>/bin/opencode`
- runs a smoke test with `opencode --version` for the current platform binary

Find the produced binary:

```bash
find packages/opencode/dist -path '*/bin/opencode' -type f
```

Example output on Apple Silicon macOS:

```text
packages/opencode/dist/opencode-darwin-arm64/bin/opencode
```

Verify the binary directly:

```bash
./packages/opencode/dist/opencode-darwin-arm64/bin/opencode --version
```

Replace `opencode-darwin-arm64` with the directory produced on your platform.

For release or npm artifacts, use the private binary prefix:

```bash
OPENCODE_BINARY_NPM_PREFIX=opencode-private \
./packages/opencode/script/build.ts
```

That creates archives and package directories named with the `opencode-private-<platform>` prefix.

## Install the local binary

Use the repo install script with `--binary`:

```bash
./install --binary "$PWD/packages/opencode/dist/opencode-darwin-arm64/bin/opencode"
```

Current behavior of `install`:

- installs to `$HOME/.opencode/bin/opencode`
- creates `$HOME/.opencode/bin` if needed
- marks the binary executable
- adds `$HOME/.opencode/bin` to your shell config unless you pass `--no-modify-path`

If you do not want the script to edit shell config files:

```bash
./install --binary "$PWD/packages/opencode/dist/opencode-darwin-arm64/bin/opencode" --no-modify-path
```

Then add this to your shell config manually if it is not already present:

```bash
export PATH="$HOME/.opencode/bin:$PATH"
```

Open a new shell or reload your config, then verify:

```bash
opencode --version
opencode --help
```

## Custom install directory

The current `install` script installs local binaries to `$HOME/.opencode/bin`. If you want a different path, copy the built binary manually:

```bash
mkdir -p "$HOME/.local/bin"
cp packages/opencode/dist/opencode-darwin-arm64/bin/opencode "$HOME/.local/bin/opencode"
chmod 755 "$HOME/.local/bin/opencode"
```

Then make sure that directory is on `PATH`:

```bash
export PATH="$HOME/.local/bin:$PATH"
opencode --version
```

## Install the Windows private MSI

Download the `opencode-private-windows-x64-msi` workflow artifact, extract it, and install the MSI:

```powershell
msiexec /i .\opencode-private-windows-x64.msi
```

The MSI installs per user under:

```text
%LOCALAPPDATA%\OpenCode Private
```

The Windows package carries its own private runtime under `runtime\`, so end users do not need to install Bun, Node.js, npm, or pnpm. The primary command is:

```powershell
opencode-private --version
opencode-private --help
```

The MSI also installs `opencode` as a compatibility alias. If another public or development OpenCode install is already on `PATH`, prefer `opencode-private` because it does not collide with other products.

Open a new terminal after installation, then verify command resolution:

```powershell
where opencode-private
where opencode
opencode-private --version
```

If an older OpenCode path still wins, run the repair script from the extracted artifact and open a new terminal:

```powershell
powershell -ExecutionPolicy Bypass -File .\repair-windows-private-path.ps1
```

### First launch and existing configs

The first interactive launch asks for the gateway URL, API key, model, and context window. If a config that already names the gateway exists (`%USERPROFILE%\.config\opencode.json` or `%USERPROFILE%\.config\opencode\opencode.json[c]`), OpenCode shows its path, gateway, and model, and asks once whether to keep using it or set the gateway up again. The answer is remembered per config file. `opencode-private setup` always reruns setup and edits the config already in effect.

### Choose which MCP servers connect

Every connected MCP server adds its tool definitions to each model request. Turn off the ones a session does not need to keep the context small. The choice is saved and applies to every later launch:

| Where    | Command                                 | Effect                                                                              |
| -------- | --------------------------------------- | ----------------------------------------------------------------------------------- |
| TUI      | `/mcps-on`                              | Connect every configured server (servers added later connect too).                  |
| TUI      | `/mcps-off`                             | Disconnect every server (servers added later stay off).                             |
| TUI      | `/mcps`, then `space`                   | Turn one server on or off. After `/mcps-off`, this picks only the servers you need. |
| Terminal | `opencode-private mcp on` / `off`       | Same as `/mcps-on` / `/mcps-off`, for the next launch.                              |
| Terminal | `opencode-private mcp only github jira` | Only the named servers connect from the next launch.                                |

`opencode-private mcp list` shows which servers are connected. A server with `"enabled": false` in its config stays off under `/mcps-on`; turn it on from `/mcps` to override that.

### TLS and corporate certificates

The MSI starts its runtime with the Windows certificate store trusted (`--use-system-ca`), so a gateway or TLS-inspecting proxy whose root CA IT deployed to Windows works without extra settings. TLS verification stays on: the launcher clears `NODE_TLS_REJECT_UNAUTHORIZED` for OpenCode, so remove any earlier workaround:

```powershell
reg delete HKCU\Environment /v NODE_TLS_REJECT_UNAUTHORIZED /f
```

If the CA is not in the Windows store, install it there, or point `NODE_EXTRA_CA_CERTS` at a PEM file that contains it.

## Uninstall the Windows private MSI

Use Windows Settings > Apps for normal removal, or run the release artifact script from PowerShell. List what it would remove first:

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall-windows-private.ps1 -DryRun
powershell -ExecutionPolicy Bypass -File .\uninstall-windows-private.ps1
```

For non-interactive removal:

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall-windows-private.ps1 -Quiet
```

The script removes every OpenCode install it finds for the current user, not only this MSI: OpenCode Private v1 and v2, the public OpenCode installers listed under Apps & features, and copies installed with npm, bun, scoop, chocolatey or the install script (`%USERPROFILE%\.opencode`). It also removes their user PATH entries, a user-level `OPENCODE_CONFIG` variable, config and data.

The config holds the gateway URL and API key, so it is copied to `%USERPROFILE%\opencode-config-backup-<timestamp>` before removal. Pass `-KeepConfig` or `-KeepData` to leave config or data in place. Installs for all users and chocolatey packages need an elevated PowerShell; the script lists them instead of failing silently, and exits with code 1 when anything is left behind.

## Maintainer workflow for this checkout

In the local maintainer checkout used for this fork, `origin` may point at upstream and `GreenHatx` may point at the fork:

```bash
git remote -v
```

To update the local enterprise branch from the fork remote, then push it:

```bash
git fetch GreenHatx enterprise-policy
git merge --ff-only GreenHatx/enterprise-policy
git push GreenHatx enterprise-policy
```

Build and publish private npm packages:

```bash
OPENCODE_NPM_PACKAGE=opencode-private-ai \
OPENCODE_BINARY_NPM_PREFIX=opencode-private \
OPENCODE_RELEASE_REPO=GreenHatx/opencode \
OPENCODE_NPM_ACCESS=restricted \
bun run --cwd packages/opencode script/publish.ts
```

For a scoped private registry package:

```bash
OPENCODE_NPM_PACKAGE=@turktelekom/opencode \
OPENCODE_BINARY_NPM_PREFIX=opencode-private \
npm config set @turktelekom:registry https://npm.pkg.github.com
```

For ordinary users who cloned `https://github.com/GreenHatx/opencode.git`, `origin` already points at the fork. They should use:

```bash
git pull --ff-only origin enterprise-policy
```

## Update an existing fork install

```bash
cd /path/to/opencode
git checkout enterprise-policy
git pull --ff-only origin enterprise-policy
bun install
./packages/opencode/script/build.ts --single
./install --binary "$PWD/packages/opencode/dist/opencode-darwin-arm64/bin/opencode"
opencode --version
```

Replace `opencode-darwin-arm64` with the platform directory produced by your build.

## Troubleshooting

### `bun install` fails

Check your Bun version:

```bash
bun --version
```

Use Bun 1.3 or newer. The repo currently pins `bun@1.3.14` as its package manager.

### The build cannot find native dependencies

Run dependency installation again from the repo root:

```bash
bun install
```

Then rebuild:

```bash
./packages/opencode/script/build.ts --single
```

The build script installs platform packages for `@opentui/core`, `@parcel/watcher`, and `@ff-labs/fff-bun` unless `--skip-install` is passed.

### `opencode` still runs an older version

Check which binary is first on `PATH`:

```bash
which opencode
opencode --version
```

If the path is not `$HOME/.opencode/bin/opencode`, either update your `PATH` or call the installed binary directly:

```bash
$HOME/.opencode/bin/opencode --version
```

### The install script changes shell config files

Pass `--no-modify-path`:

```bash
./install --binary "$PWD/packages/opencode/dist/opencode-darwin-arm64/bin/opencode" --no-modify-path
```

Then add the path manually only if you want it.

### You need a quick source-only run

You do not need to build a binary. Run the fork directly:

```bash
bun dev /path/to/project
```

That is the fastest way to test the latest enterprise-policy fork code.
