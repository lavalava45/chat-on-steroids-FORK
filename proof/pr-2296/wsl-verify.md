# Successful full local verify — unchanged PR #2296 head

- Tested SHA: `2a0fd077877c7ea1368cc2b8730cfb23dc3d1490`; base `3d9d07d7934b2158b585561b7c62b16018766076`.
- Local Ubuntu 24.04.3 LTS (WSL), Node v22.23.5, npm 10.9.9. Native Linux filesystem, isolated home/cache/temp directories, clean PR checkout, canonical upstream remote, independent `npm ci`.
- Actual command: `CI=true COS_TEST_RETRY=1 NO_COLOR=1 taskset -c 0,2,4,6 npm run verify`. The retry setting is the existing CI policy in `vitest.config.ts` and `.github/workflows/ci.yml`; the command does not exclude any additional tests or change test expectations. CPU affinity reduces local contention. The initial Windows result and earlier interrupted WSL run are not claimed to have passed; the exact cause of every earlier local failure remains uncertain.
- Completed 2026-11-29 local time. The terminal command returned exit 0 and printed `WSL_VERIFY_EXIT_CODE=0`. Main suite 513 files passed / 22 skipped (535); 12,990 tests passed / 206 skipped (13,196). Serial suite 1 file passed / 1 skipped; 6 tests passed / 24 skipped (30). Total 12,996 passed, 230 skipped, zero final failures. The 24 serial skips are the platform-conditional computer suite; the Windows serial rerun separately passed all 30 tests. The retry setting permits a failed test to retry once; no claim is made that every test passed on its first attempt.

## Reproduce in a disposable Ubuntu/WSL checkout

Use a clean native Linux filesystem, not a mounted Windows checkout. The following recreates the relevant setup; choose four allowed CPU IDs for the host (the actual run used `0,2,4,6`). The first clone/install was performed independently of the Windows app. No existing app profile is needed.

```bash
set -euo pipefail
root=$(mktemp -d /var/tmp/cos-pr2296-verify-XXXXXX)
mkdir -p "$root/home" "$root/cache" "$root/tmp" "$root/node"
export HOME="$root/home" XDG_CACHE_HOME="$root/cache" XDG_CONFIG_HOME="$root/home/.config" XDG_DATA_HOME="$root/home/.local/share" TMPDIR="$root/tmp" npm_config_cache="$root/cache/npm"
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export GIT_TERMINAL_PROMPT=0 CI=true
cd "$root"
url=https://nodejs.org/dist/v22.23.5
curl --fail --location "$url/node-v22.23.5-linux-x64.tar.xz" -o node.tar.xz
curl --fail --location "$url/SHASUMS256.txt" -o SHASUMS256.txt
grep ' node-v22.23.5-linux-x64.tar.xz$' SHASUMS256.txt | sed 's/node-v22.23.5-linux-x64.tar.xz$/node.tar.xz/' | sha256sum -c -
tar -xJf node.tar.xz -C node --strip-components=1
export PATH="$root/node/bin:$PATH"
node -v; npm -v
git clone --filter=blob:none --single-branch --branch fix/named-goal-save-durability-20261126 https://github.com/lavalava45/chat-on-steroids-FORK.git "$root/src"
cd "$root/src"
git checkout --detach 2a0fd077877c7ea1368cc2b8730cfb23dc3d1490
git remote add upstream https://github.com/totec448-spec/chat-on-steroids.git
git fetch --filter=blob:none --no-tags upstream refs/heads/main:refs/remotes/upstream/main
git merge-base --is-ancestor 3d9d07d7934b2158b585561b7c62b16018766076 refs/remotes/upstream/main
npm ci --no-audit --no-fund
test "$(git rev-parse HEAD)" = 2a0fd077877c7ea1368cc2b8730cfb23dc3d1490
test -z "$(git status --porcelain)"
export COS_TEST_RETRY=1 NO_COLOR=1
set +e
taskset -c 0,2,4,6 npm run verify > "$root/verify-retry.log" 2>&1
code=$?
tail -n 80 "$root/verify-retry.log"
printf 'WSL_VERIFY_EXIT_CODE=%s\n' "$code"
exit "$code"
```

The canonical remote is needed by the unmodified public-history privacy gate so already published upstream commits are classified correctly. The initial fresh fork-only clone failed that gate; fetching canonical `main` resolved it without suppressing the check. The successful run used the already independently installed checkout after that setup. `wsl-verify-excerpt.txt` contains selected actual command/gate/result lines, plus the captured terminal exit marker; it is not the complete verbose test log. The full local log is retained privately because arbitrary test output may contain host paths or test credentials.
