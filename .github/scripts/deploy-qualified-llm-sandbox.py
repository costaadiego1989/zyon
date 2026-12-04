"""CI-only transport: reviewed sandbox packet, exact service IDs, no rebuilds."""
import argparse, hashlib, json, os, re, subprocess, sys, time, urllib.request
from pathlib import Path

REVISION='2a783982c7147a84277fdae9ad4081abe788dfe6'
PROJECT='b8421237-6557-4677-a08c-c93453b08568'
ENVIRONMENT='a347216c-86e3-4a75-8d73-5ae6e122408c'
RUN=47350782994
REPO='costaadiego1989/zyon'
SERVICES={'api':'2fcb2906-32f3-45df-a3ce-767064b49b98','dashboard':'392d0c2f-651f-4614-8027-9aa6fc3bad94','storefront':'0722af15-fdaa-407e-ae1a-3adb3b4f131a'}
BASE=Path('.cache/llm-sandbox-deployment-20261204')
def write(name,value):
    BASE.mkdir(parents=True,exist_ok=True)
    with (BASE/name).open('x') as f:json.dump(value,f,indent=2);f.write('\n')
def command(argv,**kwargs):return subprocess.run(argv,capture_output=True,check=True,**kwargs)
def ghjson(route):return json.loads(command(['gh','api',route]).stdout)
def prepare():
    run=ghjson('repos/'+REPO+'/actions/runs/'+str(RUN))
    assert run['head_sha']==REVISION and run['status']=='completed' and run['conclusion']=='success'
    rows=ghjson('repos/'+REPO+'/actions/runs/'+str(RUN)+'/artifacts')['artifacts']
    row=next(r for r in rows if r['name']=='service-release-sandbox-'+REVISION and not r['expired'])
    directory=BASE/'download';assert not directory.exists()
    command(['gh','run','download',str(RUN),'--repo',REPO,'--name',row['name'],'--dir',str(directory)],timeout=600)
    paths=[p for p in directory.rglob('contexts.json') if p.parent.name=='railway-prebuilt-'+REVISION];assert len(paths)==1
    bundle=paths[0].parent;metadata=json.loads(paths[0].read_text())
    assert metadata['sourceRevision']==REVISION and metadata['targetEnvironment']=='sandbox'
    # Original reviewed stager checks paths, opaque SHA-256, template bytes,
    # fresh owned .cache destination, and copies without archive extraction.
    contexts={}
    for target in SERVICES:
        output='.cache/llm-sandbox-context-20261204-'+target
        result=command(['node','scripts/service-release-stage-context.mjs',str(bundle),target,output,REVISION,'sandbox'],timeout=180)
        contexts[target]=json.loads(result.stdout)
        assert contexts[target]['targetEnvironment']=='sandbox' and contexts[target]['sourceRevision']==REVISION
    write('prepared.json',{'sourceRevision':REVISION,'environmentId':ENVIRONMENT,'sourceRunId':RUN,'artifactId':row['id'],'contexts':contexts})
    print('Prepared all3 remaining sandbox contexts from qualified artifact',flush=True)
def graphql(query,variables):
    token=os.environ['RAILWAY_TOKEN'];body=json.dumps({'query':query,'variables':variables}).encode()
    request=urllib.request.Request('https://backboard.railway.com/graphql/v2',data=body,headers={'Content-Type':'application/json','Project-Access-Token':token})
    with urllib.request.urlopen(request,timeout=30) as response:result=json.load(response)
    if result.get('errors'):raise RuntimeError('scoped_Railway_query_failed')
    return result['data']
def deploy():
    prepared=json.loads((BASE/'prepared.json').read_text());assert prepared['sourceRevision']==REVISION and prepared['environmentId']==ENVIRONMENT
    assert os.environ.get('GITHUB_RUN_ATTEMPT')=='1','No automatic replay of uploads'
    targets=list(SERVICES) if os.environ.get('DEPLOY_API')=='true' else ['dashboard','storefront']
    results=[]
    for target in targets:
        context=prepared['contexts'][target];receipt=Path(context['context'])/'.stage-receipt.json'
        assert json.loads(receipt.read_text())==context
        archive=Path(context['context'])/'payload.tar.gz';digest=hashlib.sha256()
        with archive.open('rb') as source:
            for chunk in iter(lambda:source.read(1024*1024),b''):digest.update(chunk)
        assert digest.hexdigest()==context['archiveSha256']
        write(target+'-upload-started.json',{'projectId':PROJECT,'environmentId':ENVIRONMENT,'serviceId':SERVICES[target],'sourceRevision':REVISION,'archiveSha256':context['archiveSha256'],'at':time.time(),'retry':False})
        argv=['railway','up',context['context'],'--path-as-root','--no-gitignore','--project',PROJECT,'--environment',ENVIRONMENT,'--service',SERVICES[target],'--detach','--json','--message','llm-20261204-sandbox-'+target+'-'+REVISION[:12]]
        result=subprocess.run(argv,capture_output=True,timeout=1200)
        (BASE/(target+'-up.stdout.log')).write_bytes(result.stdout);(BASE/(target+'-up.stderr.log')).write_bytes(result.stderr)
        write(target+'-upload-process.json',{'argv':argv,'exitCode':result.returncode,'retry':False})
        if result.returncode:raise RuntimeError('upload_failed_or_outcome_unknown_'+target)
        records=[]
        for line in result.stdout.decode(errors='replace').splitlines():
            try:records.append(json.loads(line))
            except ValueError:pass
        matches=[r.get('deploymentId',r.get('deployment_id')) for r in records if isinstance(r,dict)]
        ids=[v for v in matches if isinstance(v,str) and re.fullmatch('[a-f0-9-]{36}',v)]
        if len(set(ids))!=1:raise RuntimeError('deployment_id_not_unique_'+target)
        deployment=ids[0];write(target+'-deployment.json',{'target':target,'deploymentId':deployment,'sourceRevision':REVISION,'environmentId':ENVIRONMENT,'serviceId':SERVICES[target],'archiveSha256':context['archiveSha256'],'nativeUploadExitCode':0})
        print(json.dumps({'target':target,'deploymentId':deployment,'nativeUploadExitCode':0}),flush=True)
        for iteration in range(180):
            value=graphql('query($id:String!){deployment(id:$id){id status}}',{'id':deployment})['deployment'];assert value['id']==deployment
            if value['status']=='SUCCESS':break
            if value['status'] in ('FAILED','CRASHED','REMOVED','REMOVING'):raise RuntimeError('deployment_'+value['status']+'_'+target)
            if iteration%6==0:print(json.dumps({'target':target,'deploymentId':deployment,'status':value['status']}),flush=True)
            time.sleep(5)
        else:raise RuntimeError('deployment_not_settled_'+target)
        results.append({'target':target,'deploymentId':deployment,'status':'SUCCESS'})
    write('deployments.json',{'sourceRevision':REVISION,'environmentId':ENVIRONMENT,'results':results,'providerCalls':0})
    print(json.dumps({'deployments':results}),flush=True)
if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('phase',choices=['prepare','deploy']);args=parser.parse_args()
    try:prepare() if args.phase=='prepare' else deploy()
    except BaseException as error:
        code=str(error) if isinstance(error,RuntimeError) else type(error).__name__
        if not re.fullmatch('[A-Za-z0-9_]+',code):code=type(error).__name__
        write('error-'+str(int(time.time()))+'.json',{'phase':args.phase,'errorCode':code,'noMutatingRetry':True});print(code,file=sys.stderr);sys.exit(1)
