# Full local verification of the interrupted-resume follow-up

Tested source `a7f6a7bad4d71b8e9b26be6616cdf7b54dc9c486`, base `3d9d07d7934b2158b585561b7c62b16018766076`. Ubuntu 24.04.3 LTS under WSL, Node 22.23.5, npm 10.9.9. The already independent native Linux checkout used for the successful `346e4aa9` run was reused. Its working tree was clean; fetch was checked against the exact new head; the two SHAs have identical package and lock files; checkout was detached at the new SHA. No code or expectations were changed. The earlier Windows exit 1 remains documented separately.

## Reproduction

Use the disposable Ubuntu/WSL setup, verified Node distribution, isolated home/cache/temp and canonical upstream remote in [wsl-verify.md](wsl-verify.md), replacing the historical checkout SHA with the tested SHA above. For a fresh setup, run `npm ci --no-audit --no-fund`. For the actual reused checkout, the invocation was equivalent to the following (set `root` to that already isolated checkout's parent directory):

```bash
set -euo pipefail
export HOME="$root/home" XDG_CACHE_HOME="$root/cache" XDG_CONFIG_HOME="$root/home/.config" XDG_DATA_HOME="$root/home/.local/share" TMPDIR="$root/tmp" npm_config_cache="$root/cache/npm"
export PATH="$root/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export CI=true COS_TEST_RETRY=1 NO_COLOR=1 GIT_TERMINAL_PROMPT=0
cd "$root/src"
old=346e4aa9006af7571a9d2625dc62775d3442acc3
head=a7f6a7bad4d71b8e9b26be6616cdf7b54dc9c486
test "$(git rev-parse HEAD)" = "$old"
test -z "$(git status --porcelain)"
test ! -e "$root/verify-resume.log"
git fetch --no-tags origin refs/heads/fix/named-goal-save-durability-20261126
test "$(git rev-parse FETCH_HEAD)" = "$head"
git diff --quiet "$old" "$head" -- package.json package-lock.json
git checkout --detach "$head"
test -z "$(git status --porcelain)"
git merge-base --is-ancestor 3d9d07d7934b2158b585561b7c62b16018766076 refs/remotes/upstream/main
node -v; npm -v; git rev-parse HEAD
set +e
taskset -c 0,2,4,6 npm run verify > "$root/verify-resume.log" 2>&1
code=$?
printf '%s\n' "$code" > "$root/verify-resume.exit"
tail -n 65 "$root/verify-resume.log"
printf 'WSL_VERIFY_EXIT_CODE=%s\n' "$code"
exit "$code"
```

The existing CI retry setting permits one retry; CPU affinity is to four allowed logical CPUs. No additional test exclusions. The complete verbose log remains private because test output may contain local paths or synthetic credentials.

## Actual result

Completed 2026-11-29 00:39 UTC. Terminal process exit 0 and independent exit file 0, with the exact tested SHA and clean checkout reconfirmed afterward. Main suite: 513 files passed, 22 skipped; 13,007 tests passed, 206 skipped. Serial suite: one file passed, one skipped; 6 tests passed, 24 skipped (platform-conditional computer tests). Total **13,013 PASS / 0 FAIL / 230 SKIP**. See [actual summary and exit marker](wsl-a7f6a7ba-excerpt.txt). This is the new SHA's full verification, not a reused result from `346e4aa9`.
