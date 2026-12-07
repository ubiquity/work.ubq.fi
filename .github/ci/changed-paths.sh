#!/usr/bin/env bash
set -euo pipefail

event=$1
base=$2
head=$3
paths=$(mktemp)
trap 'rm -f "$paths"' EXIT

range="$base..$head"
if [[ $event == pull_request ]]; then
  range="$base...$head"
fi

files=false
test=false
runtime=false
knip=false

run_all() {
  files=true
  test=true
  runtime=true
  knip=true
}

# Keep both sides of renames and preserve spaces and newlines in filenames.
if [[ -n $base && -n $head ]] && git diff --name-only --no-renames -z "$range" -- > "$paths"; then
  while IFS= read -r -d '' path; do
    files=true
    case "$path" in
      README.md|AGENTS.md|ci-optimization-report.md|docs/*.md|.github/pull_request_template.md)
        # Prettier and CSpell cover documentation.
        ;;
      tests/*)
        test=true
        ;;
      .github/knip.ts|scripts/run-knip.ts)
        knip=true
        ;;
      functions/*|server.ts|serve.ts)
        test=true
        runtime=true
        knip=true
        ;;
      *)
        # Shared configuration, workflow files, and unknown paths can affect every job.
        run_all
        break
        ;;
    esac
  done < "$paths"
else
  echo '::warning::Could not compare commits. Running every Deno check.'
  run_all
fi

{
  printf 'files=%s\n' "$files"
  printf 'test=%s\n' "$test"
  printf 'runtime=%s\n' "$runtime"
  printf 'knip=%s\n' "$knip"
} >> "$GITHUB_OUTPUT"
