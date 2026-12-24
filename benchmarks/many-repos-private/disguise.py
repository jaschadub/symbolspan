#!/usr/bin/env python3
"""python3 disguise.py <src> <dst> <repos.txt>: copy public repos under made-up names, so neither memory nor the web answers for them."""
import os, re, subprocess, sys
from concurrent.futures import ProcessPoolExecutor
src, dst, lst = sys.argv[1:4]
NAMES = {'openstack':'meridian','stackforge':'ringforge','devstack':'devring','opendev':'ringdev','keystone':'turnstile','neutron':'lattice','cinder':'basalt',
 'glance':'folio','nova':'corvid','ironic':'anvil','octavia':'moorage','barbican':'strongbox','manila':'sandbar','magnum':'fathom','trove':'larder',
 'placement':'berth','cyborg':'splint','masakari':'hatchet','mistral':'zephyr','watcher':'warden','aodh':'klaxon','zaqar':'courier','oslo':'fenwick',
 'taskflow':'chainflow','tooz':'quorumkit','castellan':'vaultkeeper'}
WORDS = {'heat':'kiln','designate':'signpost'}   # ordinary words: replaced only when not inside a longer word
RX = re.compile('|'.join(sorted(NAMES, key=len, reverse=True)) + r'|(?<![a-z])(?:heat|designate)(?![a-z])', re.I)
RXC = re.compile(r'(?<![A-Z])(?:Heat|Designate)(?=[A-Z])|(?<=[a-z])(?:Heat|Designate)(?![a-z])')
OS = re.compile(r'\b(os)([-_])(vif|brick)', re.I)
def sub(m):
    w = m.group(0); n = {**NAMES, **WORDS}[w.lower()]
    return n.upper() if w.isupper() else n.capitalize() if w[0].isupper() else n
def osub(m): return ('MR' if m.group(1).isupper() else 'mr') + m.group(2) + m.group(3)
def fix(t): return OS.sub(osub, RX.sub(sub, RXC.sub(sub, t)))
def one(r):
    d = f'{dst}/{fix(r)}'
    files = subprocess.run(['git','-C',f'{src}/{r}','ls-files','-z'],capture_output=True,text=True,check=True).stdout.split('\0')
    n = 0
    for f in filter(None, files):
        s = f'{src}/{r}/{f}'
        if os.path.islink(s) or not os.path.isfile(s): continue
        b = open(s,'rb').read(); o = f'{d}/{fix(f)}'; os.makedirs(os.path.dirname(o), exist_ok=True)
        try: b = fix(b.decode()).encode()
        except UnicodeDecodeError: pass
        open(o,'wb').write(b); os.chmod(o, os.stat(s).st_mode & 0o755 | 0o644); n += 1
    g = ['git','-C',d,'-c','user.name=dev','-c','user.email=dev@meridian.example']
    subprocess.run([*g,'init','-q','-b','main'],check=True); subprocess.run([*g,'add','-A','-f'],check=True)
    env = {**os.environ,'GIT_AUTHOR_DATE':'2026-12-01T00:00:00Z','GIT_COMMITTER_DATE':'2026-12-01T00:00:00Z'}
    subprocess.run([*g,'commit','-q','-m','Import'],check=True,env=env)
    return f'{r}\t{fix(r)}\t{n}'
if __name__ == '__main__':
    with ProcessPoolExecutor() as p:
        for l in p.map(one, open(lst).read().split()): print(l)
