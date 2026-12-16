#!/usr/bin/env bash
# Runs the workflow inside a real, throwaway n8n against the local mock API.
# Needs: an n8n install (npm install n8n) and the Node version it asks for.
#   N8N_BIN=/path/to/node_modules/.bin/n8n scripts/run-in-n8n.sh
# No API key and no cost: every call goes to scripts/mock-anthropic.js.
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
export N8N_USER_FOLDER="$work/data" N8N_DIAGNOSTICS_ENABLED=false
n8n="${N8N_BIN:-n8n}"

cat > "$work/cred.json" <<'EOF'
[{"id":"anthropicKey1","name":"Anthropic API key","type":"httpHeaderAuth","data":{"name":"x-api-key","value":"test-key"}}]
EOF
node "$here/scripts/build-workflow.js" --api-url http://127.0.0.1:8787/v1/messages --out "$work/wf.json"
# The CLI starts at a trigger node; keep only the manual one for this run.
node -e "
const f=process.argv[1];const w=require(f);w.id='claudeTriageTest1';
w.nodes=w.nodes.filter(n=>n.name!=='When called by another workflow');
delete w.connections['When called by another workflow'];
for(const n of w.nodes)if(n.credentials)n.credentials.httpHeaderAuth.id='anthropicKey1';
require('fs').writeFileSync(f,JSON.stringify(w));" "$work/wf.json"

"$n8n" import:credentials --input="$work/cred.json" >/dev/null 2>&1
"$n8n" import:workflow --input="$work/wf.json" >/dev/null 2>&1

node "$here/scripts/mock-anthropic.js" 8787 > "$work/mock.log" 2>&1 &
mock=$!
trap 'kill $mock 2>/dev/null || true' EXIT
sleep 1

"$n8n" execute --id=claudeTriageTest1 --rawOutput > "$work/run.out" 2>/dev/null
echo "Mock API calls:"; tail -n +2 "$work/mock.log"
node -e "
const t=require('fs').readFileSync(process.argv[1],'utf8');
const r=JSON.parse(t.slice(t.indexOf('\n{')+1,t.lastIndexOf('}')+1));
const rd=r.data.resultData.runData;
for(const n of ['Result','Failure'])if(rd[n]){console.log(n+':');for(const run of rd[n])for(const i of run.data.main[0])console.log('  '+JSON.stringify(i.json));}
console.log('Execution status:',r.status);" "$work/run.out"
