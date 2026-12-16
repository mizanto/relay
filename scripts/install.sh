#!/usr/bin/env bash
set -euo pipefail
umask 077

fail() { printf '%s\n' "$*" >&2; exit 1; }

dry_run=false
rollback=
while (( $# )); do
  case "$1" in
    --dry-run) dry_run=true; shift ;;
    --rollback)
      [[ $# -ge 2 && -z "$rollback" && -n "$2" ]] || fail "Pass one version to --rollback."
      rollback=$2
      shift 2 ;;
    *) fail "Usage: scripts/install.sh [--dry-run] [--rollback VERSION]" ;;
  esac
done

node -e 'process.exit(process.versions.node.split(".")[0] === "24" ? 0 : 1)' ||
  fail "Node 24 is required."

base=${RELAY_INSTALL_BASE:-"$HOME/.local/share/relay"}
policy=${RELAY_POLICY_FILE:-"$HOME/.config/model-routing/policy.toml"}
claude_skill=${RELAY_CLAUDE_SKILL_DIR:-"$HOME/.claude/skills/relay-catalog-refresh"}
codex_skill=${RELAY_CODEX_SKILL_DIR:-"$HOME/.agents/skills/relay-catalog-refresh"}
hosts="$(dirname "$policy")/hosts.toml"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/relay-install.XXXXXXXX")
lock=
skill_stage=
cleanup() {
  [[ -z "$skill_stage" ]] || rm -rf -- "$skill_stage"
  [[ -z "$lock" ]] || rm -rf -- "$lock"
  rm -rf -- "$tmp"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

path_exists() { [[ -e "$1" || -L "$1" ]]; }
valid_version() {
  [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.-]+)?(\+[A-Za-z0-9.-]+)?$ ]] ||
    fail "Invalid Relay version: $1"
}
show_diff() {
  local status=0
  diff "$@" || status=$?
  (( status <= 1 )) || fail "Could not compare files."
}
check_config() {
  [[ -f "$policy" && -r "$policy" ]] || fail "Cannot read policy: $policy"
  [[ -f "$hosts" && -r "$hosts" ]] || fail "Cannot read hosts.toml: $hosts"
  # This is a config check. Limit PATH to Git so relay check skips client probes.
  local node_path git_path
  node_path=$(node -p 'process.execPath')
  git_path=$(command -v git)
  mkdir -p -- "$tmp/bin"
  ln -s -- "$git_path" "$tmp/bin/git"
  if ! PATH="$tmp/bin" "$node_path" "$1/dist/cli/main.js" check \
      --policy "$policy" --state-dir "$tmp/state" > "$tmp/config-check.json"; then
    cat "$tmp/config-check.json" >&2
    fail "Relay could not validate the user configuration."
  fi
}
# renameSync replaces a symlink itself, including when its target is a directory.
rename_path() {
  node -e 'require("node:fs").renameSync(process.argv[1], process.argv[2])' "$1" "$2"
}
check_current() {
  if path_exists "$base/current" && [[ ! -L "$base/current" ]]; then
    fail "Expected a symlink at $base/current."
  fi
}
lock_install() {
  mkdir -p -- "$base"
  local path="$base/.install-lock"
  mkdir -- "$path" || fail "Could not acquire the installer lock at $path."
  lock=$path
  check_current
}
install_skill() {
  local source=$1 destination=$2 status=0 backup=
  if path_exists "$destination"; then
    [[ -d "$destination" && ! -L "$destination" ]] ||
      fail "Expected a skill directory at $destination."
    diff -qr -- "$destination" "$source" > /dev/null || status=$?
    (( status != 0 )) || return 0
    printf 'Skill changes for %s\n' "$destination"
    show_diff -ruN -- "$destination" "$source"
  fi
  "$dry_run" && return 0
  mkdir -p -- "$(dirname "$destination")"
  skill_stage=$(mktemp -d "$destination.stage.XXXXXXXX")
  cp -R -- "$source" "$skill_stage/skill"
  if path_exists "$destination"; then
    mkdir -p -- "$base/skill-backups"
    backup=$(mktemp -d "$base/skill-backups/$(basename -- "$destination").backup.XXXXXXXX")
    rename_path "$destination" "$backup"
    printf 'Backed up skill to %s\n' "$backup"
  fi
  if ! rename_path "$skill_stage/skill" "$destination"; then
    [[ -z "$backup" ]] || rename_path "$backup" "$destination"
    fail "Could not install skill at $destination."
  fi
  rmdir -- "$skill_stage"
  skill_stage=
}

check_current
if [[ -n "$rollback" ]]; then
  version=$rollback
  valid_version "$version"
  release="$base/$version"
  [[ -d "$release" && ! -L "$release" && -f "$release/dist/cli/main.js" ]] ||
    fail "Relay version $version is not installed."
  if ! "$dry_run"; then lock_install; fi
  check_config "$release"
else
  script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
  checkout=$(git -C "$script_dir/.." rev-parse --show-toplevel)
  commit=$(git -C "$checkout" rev-parse --verify HEAD)
  status=$(GIT_OPTIONAL_LOCKS=0 git -C "$checkout" status --porcelain --untracked-files=all)
  [[ -z "$status" ]] || fail "Install from a clean checkout of the reviewed commit."
  [[ "$(git -C "$checkout" rev-parse --verify HEAD)" == "$commit" ]] ||
    fail "HEAD changed while checking the checkout."
  mkdir -- "$tmp/source" "$tmp/release"
  git -C "$checkout" archive "$commit" | tar -xf - -C "$tmp/source"
  version=$(node -p 'require(process.argv[1]).version' "$tmp/source/package.json")
  valid_version "$version"
  release="$base/$version"
  if path_exists "$release"; then fail "Relay version $version already exists."; fi

  export npm_config_cache="$tmp/npm-cache"
  (cd "$tmp/source" && npm ci --ignore-scripts && npm run check)
  cp -R -- "$tmp/source/dist" "$tmp/source/package.json" "$tmp/source/package-lock.json" "$tmp/release/"
  (cd "$tmp/release" && npm ci --omit=dev --ignore-scripts)
  if [[ -f "$policy" && -r "$policy" ]]; then
    printf 'Policy changes from the user file to the reviewed commit\n'
    show_diff -u -- "$policy" "$tmp/source/config/policy.toml"
  fi
  check_config "$tmp/release"

  if ! "$dry_run"; then
    lock_install
    if path_exists "$release"; then fail "Relay version $version already exists."; fi
    mkdir -- "$lock/release"
    cp -R -- "$tmp/release/." "$lock/release/"
  fi
  skill="$tmp/source/skills/relay-catalog-refresh"
  [[ -f "$skill/SKILL.md" ]] || fail "The reviewed commit is missing the catalog refresh skill."
  install_skill "$skill" "$claude_skill"
  install_skill "$skill" "$codex_skill"
  if ! "$dry_run"; then rename_path "$lock/release" "$release"; fi
fi

if "$dry_run"; then
  printf 'Dry run verified Relay %s.\n' "$version"
else
  ln -s -- "$version" "$lock/current"
  rename_path "$lock/current" "$base/current"
  printf 'Current Relay version is %s.\n' "$version"
fi
printf '%s\n' 'Close open decisions before changing the policy.' 'Restart all clients after switching versions.'
