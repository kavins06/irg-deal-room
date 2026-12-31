"""Authenticated backup stream for bounded PostgreSQL custom dumps. Offline by default."""
import os,sys,secrets,stat
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.exceptions import InvalidTag
from pathlib import Path
MAGIC=b'IRG-PG-1\x00'
LIMIT=80*1024*1024
def encrypt(key,data):
 if len(data)>LIMIT or not data.startswith(b'PGDMP'):raise ValueError('Expected a bounded custom archive')
 nonce=secrets.token_bytes(12)
 return MAGIC+nonce+AESGCM(key).encrypt(nonce,data,MAGIC)
def decrypt(key,blob):
 if not blob.startswith(MAGIC) or len(blob)>LIMIT+len(MAGIC)+28:raise ValueError('Unknown archive')
 offset=len(MAGIC)
 data=AESGCM(key).decrypt(blob[offset:offset+12],blob[offset+12:],MAGIC)
 if not data.startswith(b'PGDMP'):raise ValueError('Unexpected archive type')
 return data
if __name__=="__main__":
 mode=sys.argv[1]
 if mode=='self-test':
  key=secrets.token_bytes(32)
  sample=b'PGDMP'+secrets.token_bytes(8192)
  blob=encrypt(key,sample)
  if decrypt(key,blob)!=sample:raise RuntimeError
  for k,copy in [(key,blob[:-1]),(key,blob[:-1]+bytes([blob[-1]^1])),(secrets.token_bytes(32),blob)]:
   try:decrypt(k,copy)
   except InvalidTag:continue
   raise RuntimeError('Unauthenticated data accepted')
  print('PASS authenticated backup round trip and rejection of truncation, tampering and wrong key')
 else:
  path=Path(sys.argv[2])
  if path.is_symlink() or not stat.S_ISREG(path.stat().st_mode) or path.stat().st_mode&0o077:raise ValueError('Recovery key must be private')
  key=path.read_bytes()
  if len(key)!=32:raise ValueError('Unexpected key length')
  data=sys.stdin.buffer.read(LIMIT+256)
  sys.stdout.buffer.write({'encrypt':encrypt,'decrypt':decrypt}[mode](key,data))
