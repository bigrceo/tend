#!/bin/bash
# Put the coin live on the site (~30 s, no code change):
#   scripts/set-ca.sh 0x<token> ['$TEND'] ['https://<montra page>'] [0x<vault>]
# Writes the values into wrangler.jsonc vars and redeploys the Cloudflare worker.
set -e; cd "$(dirname "$0")/.."
CA="$1"; TICKER="${2:-\$TEND}"; BUY="$3"; VAULT="$4"
[[ "$CA" =~ ^0x[0-9a-fA-F]{40}$ ]] || { echo "bad CA: $CA"; exit 1; }
[[ "$TICKER" =~ ^\$[A-Za-z0-9]{2,10}$ ]] || { echo "ticker must look like \$ABC"; exit 1; }
[[ -z "$BUY" || "$BUY" =~ ^https:// ]] || { echo "buy url must be https"; exit 1; }
[[ -z "$VAULT" || "$VAULT" =~ ^0x[0-9a-fA-F]{40}$ ]] || { echo "bad vault: $VAULT"; exit 1; }
python3 - "$CA" "$TICKER" "$BUY" "$VAULT" <<'P'
import re,sys
ca,tk,buy,v=sys.argv[1:]
s=open('wrangler.jsonc').read()
def put(k,val):
    global s; s=re.sub(r'"%s": "[^"]*"'%k,'"%s": "%s"'%(k,val),s)
put('TOKEN_ADDRESS',ca); put('TICKER',tk)
if buy: put('BUY_URL',buy)
if v: put('VAULT_ADDRESS',v)
open('wrangler.jsonc','w').write(s)
P
npx wrangler deploy 2>&1 | grep -E "https://|ERROR"
