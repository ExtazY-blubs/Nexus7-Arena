#!/usr/bin/env bash
# Nexus7 one-click start for macOS / Linux:  ./start-mac-linux.sh
# First run: installs packages, creates .env with a random secret, sets up the database.
set -e
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Node.js is not installed. Get the LTS version from https://nodejs.org"; exit 1; }
[ -d node_modules ] || { echo "Installing packages (first run only)..."; npm install; }
if [ ! -f .env ]; then
  cp .env.example .env
  secret=$(node -e "process.stdout.write(require('crypto').randomBytes(48).toString('hex'))")
  node -e "const f='.env';const fs=require('fs');fs.writeFileSync(f,fs.readFileSync(f,'utf8').replace(/^SESSION_SECRET=.*$/m,'SESSION_SECRET=$secret'))"
  echo "Created .env"
fi
npm run migrate
if ! node -e "const D=require('better-sqlite3');process.exit(new D('data/nexus7.db').prepare('select count(*) c from staff').get().c?0:1)"; then
  echo; echo "No staff account yet. Create the first Super Admin now:"; npm run create-admin
fi
( sleep 2; (command -v open >/dev/null && open http://localhost:3000) || (command -v xdg-open >/dev/null && xdg-open http://localhost:3000) || true ) &
echo "Starting Nexus7. Press Ctrl+C to stop."
exec node server.js
