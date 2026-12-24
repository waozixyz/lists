"""Run via ziran/tools/private-app with a synthetic account and loopback-only node."""
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time

assert set(name for _, name in socket.if_nameindex()) == {'lo'}
mesh = Path('../mesh-server/mesh').resolve()
with tempfile.TemporaryDirectory() as folder:
    root = Path(folder)
    env = {k:v for k,v in os.environ.items() if not k.startswith(('MESH_', 'DAOCHI_'))}
    env.update(MESH_ADDR='127.0.0.1:18743', MESH_DB=str(root / 'mesh.db'),
               MESH_NODE_IDENTITY_KEY_FILE=str(root / 'node.key'), MESH_TOKEN_SECRET_HEX=os.urandom(32).hex(),
               MESH_LAN_ONLY='1', MESH_LAN_NETWORKS='127.0.0.1/8', MESH_BASE_URL='http://127.0.0.1:18743',
               MESH_BTC_RATE_REFRESH_ENABLED='0', MESH_XMR_RATE_REFRESH_ENABLED='0',
               MESH_LAN_DISCOVERY='0', MESH_NODE_SYNC_INTERVAL_SECONDS='0', NO_PROXY='*', no_proxy='*')
    with subprocess.Popen([mesh], cwd=root, env=env) as node:
        try:
            for _ in range(100):
                assert node.poll() is None
                try:
                    socket.create_connection(('127.0.0.1',18743),timeout=.2).close()
                    break
                except OSError:
                    time.sleep(.05)
            subprocess.run(['build/check-sync'],check=True,timeout=60,env=env)
        finally:
            node.terminate()
            node.wait(timeout=10)
