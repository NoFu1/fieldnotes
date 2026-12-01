#!/bin/sh
# Run once from your own terminal to initialize the Fieldnotes source repository.
set -eu
cd "$(dirname "$0")/.."
if [ -e .git ]; then
  printf '%s\n' 'A Git repository already exists here; no changes made.'
  exit 0
fi
git init -b main
git add -- .
if git var GIT_AUTHOR_IDENT >/dev/null 2>&1; then
  git commit -m "Initial Fieldnotes app"
else
  printf '%s\n' 'Repository initialized and source staged.' 'Set your Git user.name and user.email, then run: git commit -m "Initial Fieldnotes app"'
fi
