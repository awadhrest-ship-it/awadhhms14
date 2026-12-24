#!/bin/bash
pgrep mongod >/dev/null || { nohup /tmp/mamba/envs/mongo/bin/mongod --dbpath /tmp/mdb --bind_ip 127.0.0.1 --port 27017 >/tmp/mongod.log 2>&1 & sleep 4; }
cd /home/claude/work/AwadhHMS-main/server
export MONGO_URI=mongodb://127.0.0.1:27017/awadh_e2e_test JWT_SECRET=e2e PORT=5000
ALLOW_SEED_WIPE=yes node seed/seed.js >/tmp/e2e-seed.log 2>&1
nohup node server.js >/tmp/e2e-server.log 2>&1 &
cd ../client && nohup npx vite preview --port 4173 --host 127.0.0.1 >/tmp/e2e-web.log 2>&1 &
sleep 7; curl -s -o /dev/null -w "api %{http_code} web %{http_code}\n" http://127.0.0.1:5000/api/health http://127.0.0.1:4173/ 
timeout 230 python3 /tmp/e2e.py 2>&1 | tail -40
pkill -f "vite preview"; pkill -f "node server.js"
