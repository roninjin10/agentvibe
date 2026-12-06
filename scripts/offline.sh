#!/usr/bin/env bash
# A fresh Linux network namespace contains loopback and has no external route.
set -euo pipefail
exec unshare -Urn python3 - "$@" <<'PY'
import fcntl
import os
import socket
import struct
import sys

assert [name for _, name in socket.if_nameindex()] == ["lo"]
with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
    flags = fcntl.ioctl(sock, 0x8913, struct.pack("16sH14x", b"lo", 0))
    name, current = struct.unpack("16sH14x", flags)
    fcntl.ioctl(sock, 0x8914, struct.pack("16sH14x", name, current | 1))
print("Network namespace: loopback only", flush=True)
os.execvp(sys.argv[1], sys.argv[1:])
PY
