#!/usr/bin/env bash
# PreToolUse hook: xavfli buyruqlarni bloklaydi (exit 2).
input="$(cat)"
for pattern in 'rm -rf /' 'rm -rf ~' 'git push --force' 'git push -f ' 'git reset --hard' 'wrangler pages deployment delete'; do
  if printf '%s' "$input" | grep -qF -- "$pattern"; then
    echo "Bloklandi: xavfli buyruq ($pattern)" >&2
    exit 2
  fi
done
exit 0
