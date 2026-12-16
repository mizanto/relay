#!/usr/bin/env bash
# Live catalog check for task 3.5. Recommendations only: it never delegates and never calls a model.
#   scripts/live-check.sh prepare   build, run `relay check`, print the one instruction for the T3 thread
#   scripts/live-check.sh run       import the saved T3 results and print the five recommendations
# All state lives in a temporary directory. ~/.config and ~/.local/state are never touched.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RELAY="$ROOT/dist/cli/main.js"
POLICY="$ROOT/config/policy.toml"
PROJECT="$ROOT"
LIVE="${RELAY_LIVE_DIR:-${TMPDIR:-/tmp}/relay-live}"
STATE="$LIVE/state"

case "${1:-}" in
  prepare)
    (cd "$ROOT" && npm ci --silent && npm run build --silent)
    mkdir -p "$LIVE"
    node "$RELAY" check --policy "$POLICY" --project "$PROJECT" --state-dir "$STATE" > "$LIVE/check.json" || true
    node -e '
      const { ok, checks } = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      for (const c of checks) console.log(c.status.toUpperCase().padEnd(5), c.name.padEnd(14), c.detail);
      if (!ok) { console.log("\nrelay check failed, fix it before the live run."); process.exit(1); }' "$LIVE/check.json"
    cat <<TEXT

Open ONE T3 thread in $PROJECT and send this (it uses parent-thread quota only):

  Call orchestrator_capabilities once, with no search. Write the complete JSON result to
  $LIVE/capabilities.json without changing it. Don't call delegate_task or any other tool.

If a policy model is missing and the list is short, run: $0 run
It prints which models to search for. Ask the same thread to call orchestrator_capabilities with
search set to that exact ID and save the result to $LIVE/search-<MODEL>.json. Create the parent
directory first for IDs with a slash, then run it again.
When capabilities.json exists, run: $0 run
TEXT
    ;;
  run)
    [ -f "$LIVE/capabilities.json" ] || { echo "Missing $LIVE/capabilities.json. Run '$0 prepare' first."; exit 1; }
    version() { node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).checks.find(c=>c.name===process.argv[2]);process.stdout.write(c&&c.status==="ok"?c.detail:"")' "$LIVE/check.json" "client:$1"; }
    flags=()
    for client in t3 codex claude opencode; do
      v="$(version "$client")"; [ -n "$v" ] && flags+=("--$client-version" "$v")
    done
    rm -rf "$STATE"
    summary() { node -e '
      const out = JSON.parse(require("fs").readFileSync(0, "utf8"));
      for (const p of out.providers) {
        console.log(`  ${p.provider} (${p.instance}, ${p.coverage})` + (p.absent.length ? ` absent: ${p.absent.join(", ")}` : ""));
        for (const m of p.models) console.log(`    ${m.model.padEnd(18)} efforts ${m.efforts.join("/") || "NONE"}  speed option ${m.speedOption}`);
      }'; }
    echo "== import"
    node "$RELAY" catalog import --policy "$POLICY" --project "$PROJECT" --state-dir "$STATE" ${flags[@]+"${flags[@]}"} < "$LIVE/capabilities.json" | summary
    for f in "$LIVE"/search-*.json "$LIVE"/search-*/*.json; do
      [ -f "$f" ] || continue
      model="${f#"$LIVE"/search-}"; model="${model%.json}"
      echo "== search $model"
      node "$RELAY" catalog import --policy "$POLICY" --project "$PROJECT" --state-dir "$STATE" --search "$model" < "$f" | summary
    done
    echo "== recommendations"
    P="\"project\":\"$PROJECT\",\"depth\":0"
    ask() {
      printf '%s' "$2" | node "$RELAY" route --policy "$POLICY" --state-dir "$STATE" | node -e '
        const d = JSON.parse(require("fs").readFileSync(0, "utf8")), r = d.route, x = d.dispatch;
        console.log(`${process.argv[1]}\n  ${d.action} [${d.reasons.join(", ")}]`);
        if (r) console.log(`  ${r.role} ${r.model} ${r.effort}  unverified: ${(r.unverified || []).join(",") || "-"}`);
        if (x) console.log(`  instance ${x.target.providerInstanceId}  options ${JSON.stringify(x.target.options)}  ${x.role}, ${x.isolation}`);
        if (d.refresh) console.log(`  SEARCH FOR: ${d.refresh.search.join(", ")}  (save to $LIVE/search-<MODEL>.json, then run again)`);' "$1"
    }
    ask "1 find files (expect luna low)" '{"category":"find_files_and_symbols","size":"normal","risk":"low","access":"read","needs":["shell"],'"$P"'}'
    ask "2 implement feature (expect sol medium, shared)" '{"category":"implement_feature","size":"normal","risk":"normal","access":"write","needs":["shell"],'"$P"'}'
    ask "3 independent review (expect sonnet medium)" '{"category":"routine_review","size":"normal","risk":"low","access":"read","needs":["shell"],"independentFrom":"openai",'"$P"'}'
    ask "4 complex debugging (expect astra medium)" '{"category":"complex_debugging","size":"large","risk":"normal","access":"read","needs":["shell"],'"$P"'}'
    ask "5 image analysis (expect terra medium, unverified inputs)" '{"category":"analyze_images","size":"normal","risk":"low","access":"read","needs":[],"inputs":["image"],'"$P"'}'
    ;;
  *)
    echo "Usage: $0 prepare | run"; exit 1 ;;
esac
