#!/bin/bash
# usage: .orchestrator/run.sh <prompt-file> <logname> [session-id-to-resume | new:<uuid>]
cd "$(dirname "$0")/.."
PROMPT="$(cat "$1")"
ARGS=()
if [[ "$3" == new:* ]]; then ARGS=(--session-id "${3#new:}"); elif [ -n "$3" ]; then ARGS=(--resume "$3"); fi
/Users/jt/.local/bin/claude -p "$PROMPT" "${ARGS[@]}" \
  --allowedTools "Read,Edit,Write,MultiEdit,Glob,Grep,LS,Bash(npm:*),Bash(npx:*),Bash(node:*),Bash(python:*),Bash(python3:*),Bash(.venv/bin/python:*),Bash(.venv/bin/pip:*),Bash(pip:*),Bash(git:*),Bash(ls:*),Bash(mkdir:*),Bash(cat:*)" \
  --output-format json > ".orchestrator/logs/$2.json" 2> ".orchestrator/logs/$2.err"
echo "exit=$?" >> ".orchestrator/logs/$2.err"
