#!/bin/sh
# Runs one hook script of the checkout that the session's current folder is in: run-hook.sh <script> [args].
# `.claude/settings.json` names this file through $CLAUDE_PROJECT_DIR, so a session in a subfolder still finds it.
# The script it runs is the current checkout's own copy, because `decision-context.py` and `typecheck-hook.py`
# read the tree they sit in, and $CLAUDE_PROJECT_DIR stays the launch tree when a session moves to a worktree.
# Outside any such checkout it runs the copy beside this file. No extra process: the walk is shell built-ins.
name=$1
shift
top=$PWD
while [ -n "$top" ] && [ ! -x "$top/scripts/$name" ]; do top=${top%/*}; done
[ -n "$top" ] || top=${0%/scripts/*}
exec "$top/scripts/$name" "$@"
