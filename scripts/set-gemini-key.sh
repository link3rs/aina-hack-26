#!/bin/zsh
# Demana la clau de Google AI Studio (Gemini) sense mostrar-la i la desa a .env (no surt per pantalla ni queda a l'historial).
cd "$(dirname "$0")/.." || exit 1
printf "Enganxa la clau de Google AI Studio (Gemini) i prem Enter (no es veurà): "
read -rs KEY; echo
[ -z "$KEY" ] && { echo "Cap clau introduïda. No s'ha canviat res."; exit 1; }
KEY="$KEY" python3 - <<'PY'
import os,re
k=os.environ['KEY'].strip()
s=open('.env').read()
s,n=re.subn(r'(?m)^GEMINI_API_KEY=.*$', lambda m:'GEMINI_API_KEY='+k, s)
if not n: s=s.rstrip('\n')+'\nGEMINI_API_KEY='+k+'\n'
open('.env','w').write(s)
print("Clau desada a .env (%d caràcters)." % len(k))
PY
