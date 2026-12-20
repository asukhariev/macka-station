#!/bin/bash
# Runs on the VPS after the files are copied. Safe to run again.
# The main mix (macka-radio) is not restarted or changed.
set -euo pipefail
cd /srv/macka/stations

echo "server: $(nproc) cores, load $(cut -d' ' -f1-3 /proc/loadavg), $(free -m | awk '/Mem/{print $7}') MB free"
python3 -c "import numpy, psycopg2"

# The same database as the main mix.
(umask 077; systemctl show -p Environment --value macka-radio | tr ' ' '\n' | grep '^DATABASE_URL=' > /etc/macka-stations.env)
set -a; . /etc/macka-stations.env; set +a
python3 import_genres.py

cp macka-stations.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable -q macka-stations
systemctl restart macka-stations

# Add the include to the site once; undo it if nginx does not accept the result.
cp nginx.conf /etc/nginx/snippets/macka-stations.conf
site=$(readlink -f "$(grep -lRE 'server_name[^;]*macka\.agtc\.app' /etc/nginx/sites-enabled /etc/nginx/conf.d \
  | xargs grep -lE 'location.*stream' | head -1)")
if ! grep -q macka-stations.conf "$site"; then
  backup=/root/nginx-macka-before-stations.conf
  cp "$site" "$backup"
  python3 add_include.py "$site"
  if ! nginx -t; then cp "$backup" "$site"; echo "nginx config restored"; exit 1; fi
fi
nginx -t && systemctl reload nginx

# Check through the public address: the list, then a real stream from a cold start.
sleep 2
curl -sf https://macka.agtc.app/s/stations; echo
bytes=$(curl -s -m 8 https://macka.agtc.app/s/jazz/stream | wc -c || true)
echo "jazz: $bytes bytes in 8 s, $(curl -sf https://macka.agtc.app/s/jazz/now)"
[ "$bytes" -gt 200000 ]
curl -sf https://macka.agtc.app/now; echo " main mix ok"
