#!/usr/bin/env python
# Host-side witness for the two disposable test units. Never accepts a path, command,
# credential or scope from a test account. Works with the CentOS 7 system Python.
from __future__ import print_function
import hashlib
import json
import os
import re
import socket
import subprocess
import sys
import time

root = os.environ.get('LC_VM_PROOF_ROOT', '/srv/lengchuang-ai/staging/vm-acceptance-1128')
with open(os.path.join(root, 'units.json')) as f:
    cfg = json.load(f)
if (not os.path.realpath(root).startswith('/srv/lengchuang-ai/staging/') or
        cfg['scope'] != 'vmproof' or cfg['channels'] != '/run/lc-vm-proof' or
        os.path.realpath(cfg['store']) != os.path.join(root, 'store') or
        not cfg['image'].startswith('lengchuang-runner-vm:')):
    raise RuntimeError('requires the private VM acceptance stack')
action, uid = sys.argv[1:3]
if not re.match(r'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\Z', uid):
    raise ValueError('invalid fixture ID')
name = 'lc-unit-vmproof-' + uid
disk = os.path.join(cfg['store'], 'disks', uid + '.ext4')

def output(args):
    return subprocess.check_output(args).decode('utf-8', 'replace')

def inspect():
    data = json.loads(output(['docker','inspect',name]))[0]
    labels = data['Config']['Labels']
    if (labels.get('io.lengchuang.runtime.scope') != 'vmproof' or labels.get('io.lengchuang.runtime.id') != uid or
            labels.get('io.lengchuang.isolation') != 'vm-v1' or data['Config']['Image'] != cfg['image']):
        raise ValueError('unexpected test unit')
    return data

def state():
    data = inspect()
    pid = data['State']['Pid']
    if not data['State']['Running'] or not pid:
        return {'running':False}
    memory = None
    with open('/proc/%d/cgroup' % pid) as f:
        for line in f:
            _, controllers, folder = line.rstrip().split(':',2)
            if 'memory' in controllers.split(','):
                with open('/sys/fs/cgroup/memory' + folder + '/memory.max_usage_in_bytes') as usage:
                    memory = int(usage.read())
    if not memory:
        raise RuntimeError('missing measured cgroup peak')
    ready = None
    proc = subprocess.Popen(['docker','logs','--tail','50',name], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    lines = proc.communicate()[0].decode('utf-8','replace').splitlines()
    for line in lines:
        try:
            item = json.loads(line)
            if isinstance(item,dict) and item.get('event') == 'vm-ready':
                ready = {k:item[k] for k in ('bootId','kernel','uid')}
        except ValueError:
            pass
    mounts = data['Mounts']
    work = [m for m in mounts if m['Destination']=='/work/work.ext4' and m['Source']==disk and m['RW']]
    if len(work)!=1 or data['HostConfig']['NetworkMode']!='none' or not data['HostConfig']['ReadonlyRootfs']:
        raise RuntimeError('unexpected filesystem or network boundary')
    return {'running':True,'at':int(time.time()*1000),'ready':ready,'pid':pid,'diskInode':os.stat(disk).st_ino,
            'memoryPeakBytes':memory,'containerLimitBytes':data['HostConfig']['Memory'],'oom':data['State']['OOMKilled']}

def stop():
    inspect()
    stream = socket.socket(socket.AF_UNIX)
    stream.settimeout(30)
    try:
        stream.connect(cfg['channels']+'/manager.sock')
        stream.sendall((json.dumps({'action':'stop','id':uid,'reason':'idle'})+'\n').encode('ascii'))
        return json.loads(stream.makefile('rb').readline())
    finally: stream.close()

def stopped_usage():
    key = hashlib.sha256(('vmproof:' + uid).encode('ascii')).hexdigest()[:16]
    result = None
    with open(os.path.join(cfg['store'], 'usage.jsonl')) as log:
        for line in log:
            row = json.loads(line)
            if row.get('runtime_hash') == key:
                result = row
    if not result or not result.get('memory_peak_bytes') or result.get('oom_killed'):
        raise RuntimeError('missing healthy memory high-water record')
    return result

def peek():
    data=inspect()
    token=next(k.split('=',1)[1] for k in data['Config']['Env'] if k.startswith('LC_PROJECT_TOKEN='))
    # Keep the scoped credential out of argv, reports, and process listings.
    try:
        from http.client import HTTPConnection
    except ImportError:
        from httplib import HTTPConnection
    stream=socket.socket(socket.AF_UNIX)
    stream.settimeout(6)
    stream.connect(os.path.join(cfg['channels'],uid,'unit','control.sock'))
    conn=HTTPConnection('127.0.0.1:3080',timeout=6);conn.sock=stream
    try:
        conn.request('POST','/__lingchuang/preview',json.dumps({'projectId':uid}),
                     {'Authorization':'Bearer '+token,'Content-Type':'application/json'})
        response=conn.getresponse()
        if response.status!=200:raise RuntimeError('guest preview status %d' % response.status)
        html=json.loads(response.read())['html'] or ''
        return hashlib.sha256(html.encode('utf-8')).hexdigest()
    finally:conn.close()

def offline(label):
    if subprocess.call(['docker','container','inspect',name],stdout=open(os.devnull,'w'),stderr=subprocess.STDOUT)==0:
        raise RuntimeError('offline evidence needs a detached work disk')
    def debug(command):
        proc=subprocess.Popen(['debugfs','-R',command,disk],stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
        result=proc.communicate()[0].decode('utf-8','replace')
        if proc.returncode:raise RuntimeError('debugfs failed')
        return '\n'.join(result.splitlines()[1:])
    def stat(filename):
        info=debug('stat /workspace/'+filename)
        if 'File not found' in info:return None
        mode=re.search(r'Type:\s+regular\s+Mode:\s+(\d+)',info)
        owners=re.search(r'User:\s+(\d+)\s+Group:\s+(\d+)',info)
        if not mode or not owners:raise RuntimeError('malformed inode stat')
        return {'mode':mode.group(1),'uid':int(owners.group(1)),'gid':int(owners.group(2)),
                'content':debug('cat /workspace/'+filename)}
    other='b' if label=='a' else 'a'
    return {'own':stat(label+'.txt'),'other':stat(other+'.txt'),'shared':stat('shared-name.txt'),'inode':os.stat(disk).st_ino}

if action=='status': result=state()
elif action=='restart':
    inspect()
    subprocess.check_call(['docker','restart','-t','15',name],stdout=open(os.devnull,'w'))
    result=True
elif action=='preview': result=peek()
elif action=='stop': result=stop()
elif action=='usage': result=stopped_usage()
elif action=='disk' and sys.argv[3] in ('a','b'): result=offline(sys.argv[3])
elif action in ('signals','release'):
    prefix=os.path.join(root,'fixture','signals',uid+'-')
    if action=='signals':
        result={label:open(prefix+label).read(640) for label in
                [f[len(uid)+1:] for f in os.listdir(os.path.dirname(prefix)) if f.startswith(uid+'-')]}
    else:
        for label in ('a','b'):
            with open(prefix+label+'-restart-release','a'): pass
        result=True
else: raise ValueError('invalid test action')
print(json.dumps(result))
