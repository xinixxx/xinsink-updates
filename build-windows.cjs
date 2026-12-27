'use strict';
// GitHub Actions runs this in an isolated Ubuntu workspace after checking
// release order. Only the verified Electron archive and signed app go in.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {tmpdir}=require('node:os');

const ELECTRON='45.0.0';
const RUNTIME='electron-v'+ELECTRON+'-win32-x64.zip';
// https://github.com/electron/electron/releases/tag/v45.0.0
const RUNTIME_SHA256='ae53887a23bb640369c93dbd38c408a2af5c0deb86f2fa76c6c244cb444b7f47';
const FOLDER='xinsink-Windows';
const ZIP=FOLDER+'-x64.zip';
const LOCALE_PACKS=new Set(['ko.pak','en-US.pak','ja.pak']);
const sha256=filename=>createHash('sha256').update(fs.readFileSync(filename)).digest('hex');

function verifyRuntime(archive){
  if(sha256(archive)!==RUNTIME_SHA256)throw Error('Electron 45.0.0 Windows x64 checksum mismatch');
}

function download(url,destination){
  execFileSync('curl',['-fsSL','--retry','3','--max-time','150','--proto','=https','--proto-redir','=https',
    '-o',destination,url],{stdio:'inherit'});
}

// The public repo has no npm install step. Verify both build-only JS packages
// before extraction, outside the ZIP tree, without running install scripts.
function loadIconEditor(scratch){
  const modules=path.join(scratch,'node_modules');
  for(const [name,version,digest] of [
    ['pe-library','2.0.3','a0e56f1c62c6e813458923c8936e57e36f23a2075708e41c73e536448c428dd1'],
    ['resedit','3.1.1','11bbe2a8b75f7f57f15eaa18af4c0bcb124c60a1b9b7672d2d4255944a4bd15e']
  ]){
    const filename=name+'-'+version+'.tgz',archive=path.join(scratch,filename);
    download('https://registry.npmjs.org/'+name+'/-/'+filename,archive);
    if(sha256(archive)!==digest)throw Error(name+' checksum mismatch');
    const target=path.join(modules,name);
    fs.mkdirSync(target,{recursive:true});
    execFileSync('tar',['-xzf',archive,'-C',target,'--strip-components=1']);
  }
  return require(path.join(modules,'resedit/dist/index.js'));
}

// Explorer uses the executable's resource group, independently of BrowserWindow.
// Use only the .ico from the verified app staged below.
function embedIcon(runtime,{NtExecutable,NtExecutableResource,Resource,Data}){
  const filename=path.join(runtime,'xinsink.exe');
  const ico=Data.IconFile.from(fs.readFileSync(path.join(runtime,'resources/app/icon.ico')));
  const exe=NtExecutable.from(fs.readFileSync(filename));
  const resources=NtExecutableResource.from(exe);
  const groups=Resource.IconGroupEntry.fromEntries(resources.entries);
  if(groups.length!==1||!ico.icons.length)throw Error('Unexpected Windows icon resources');
  Resource.IconGroupEntry.replaceIconsForResource(resources.entries,groups[0].id,groups[0].lang,ico.icons.map(i=>i.data));
  resources.outputResource(exe);
  const output=Buffer.from(exe.generate());
  const {entries}=NtExecutableResource.from(NtExecutable.from(output));
  const [group]=Resource.IconGroupEntry.fromEntries(entries);
  if(group?.icons.length!==ico.icons.length||ico.icons.some(({data,width,height},i)=>{
    const icon=group.icons[i];
    const entry=entries.find(e=>e.type===3&&e.lang===group.lang&&e.id===icon.iconID);
    return !entry||icon.width!==width||icon.height!==height||
      !Buffer.from(entry.bin).equals(Buffer.from(data.isIcon()?data.generate():data.bin));
  }))throw Error('Embedded Windows icon verification failed');
  fs.writeFileSync(filename,output);
}

function stage(runtime,bytes,readPackage,publicKey){
  const {version,files}=readPackage(bytes,publicKey);
  for(const name of ['bootstrap.cjs','updater.cjs','update-key.cjs','update-package.cjs','github-feed.cjs',
                     'project-files.cjs','icon.ico','icon.png']){
    if(!files.get(name)?.length)throw Error('Missing application file '+name);
  }
  if(files.get('update-key.cjs').toString('utf8').trim()!=='module.exports='+JSON.stringify(publicKey)+';')
    throw Error('Bundled updater does not use the release key');
  const inRuntime=name=>path.join(runtime,name);
  for(const name of ['electron.exe','LICENSE','LICENSES.chromium.html','resources.pak',
                     'icudtl.dat','ffmpeg.dll','locales/en-US.pak','locales/ko.pak']){
    if(!fs.statSync(inRuntime(name)).isFile()||!fs.statSync(inRuntime(name)).size)
      throw Error('Missing Windows runtime file '+name);
  }
  if(fs.readFileSync(inRuntime('version'),'utf8').trim()!==ELECTRON)
    throw Error('Unexpected Electron version');
  fs.rmSync(inRuntime('resources/default_app.asar'),{force:true});
  if(fs.readdirSync(inRuntime('resources')).length)throw Error('Unexpected runtime resources');
  fs.renameSync(inRuntime('electron.exe'),inRuntime('xinsink.exe'));
  fs.renameSync(inRuntime('LICENSE'),inRuntime('LICENSE.electron.txt'));
  fs.mkdirSync(inRuntime('resources/app/ui'),{recursive:true});
  for(const [name,data] of files){
    fs.writeFileSync(inRuntime('resources/app/'+name),data,{flag:'wx'});
  }
  fs.writeFileSync(inRuntime('README.txt'),[
    'xinsink '+version+'   |   Windows x64','',
    '1. ZIP 파일의 압축을 모두 풀고 xinsink-Windows 폴더를 엽니다.',
    '2. xinsink.exe를 실행합니다. 실행 파일과 나머지 파일을 같은 폴더에 보관하세요.',
    '3. 반주를 가져오고 녹음 대상을 고른 뒤 R을 눌러 녹음하세요.',
    '   Space로 재생하고 S로 클립을 나눌 수 있습니다.','',
    '환경설정 → 업데이트에서 새 버전을 확인하세요. 공식 배포처가 미리 설정되어 있습니다.',
    'https://github.com/xinixxx/xinsink-updates','',
    '런타임 라이선스는 LICENSE.electron.txt와 LICENSES.chromium.html을 참조하세요.',''
  ].join('\r\n'),{flag:'wx'});
  return version;
}

// Only regular files, in deterministic path order. Exclude machine-specific
// timestamps, ownership and extra fields from the published ZIP.
function entries(root){
  const names=[];
  function visit(relative){
    for(const item of fs.readdirSync(path.join(root,relative),{withFileTypes:true})){
      const name=relative+'/'+item.name;
      if(/[\r\n]/.test(name))throw Error('Invalid filename');
      if(item.isDirectory())visit(name);
      else if(item.isFile()){
        // Limit only Chromium translations in the ZIP. Keep ICU, fonts,
        // codecs, graphics fallbacks and every signed app file intact.
        if(relative===FOLDER+'/locales'&&item.name.endsWith('.pak')&&!LOCALE_PACKS.has(item.name))continue;
        names.push(name);
      }
      else throw Error('Unexpected runtime entry '+name);
    }
  }
  visit(FOLDER);
  return names.sort();
}

function main(){
  const {readPackage,compareVersions}=require('./update-package.cjs');
  const publicKey=require('./update-key.cjs');
  const bytes=fs.readFileSync('xinsink-win-x64.xup');
  const scratch=fs.mkdtempSync(path.join(tmpdir(),'xinsink-build-'));
  const runtime=path.join(scratch,FOLDER),archive=path.join(scratch,RUNTIME);
  const out=path.resolve(ZIP);
  if(fs.existsSync(out))throw Error('Refusing to modify a previous build');
  download('https://github.com/electron/electron/releases/download/v'+ELECTRON+'/'+RUNTIME,archive);
  verifyRuntime(archive);
  execFileSync('unzip',['-q',archive,'-d',runtime]);
  const version=stage(runtime,bytes,readPackage,publicKey);
  // Preserve the original ZIP checksum on manual reruns of previous releases.
  if(compareVersions(version,'0.36.0')>0)embedIcon(runtime,loadIconEditor(scratch));
  const names=entries(scratch);
  let unpacked=0;
  for(const name of names){
    const file=path.join(scratch,name);
    unpacked+=fs.statSync(file).size;
    fs.chmodSync(file,name.endsWith('.exe')?0o755:0o644);
    fs.utimesSync(file,946684800,946684800);
  }
  execFileSync('zip',['-X','-q','-6',out,'-@'],{cwd:scratch,input:names.join('\n')+'\n',env:{...process.env,TZ:'UTC'}});
  execFileSync('unzip',['-tq',out]);
  const digest=sha256(out);
  console.log('Installed',unpacked,'bytes, signed update',bytes.length,'bytes');
  console.log('Built v'+version,ZIP,names.length+' files',fs.statSync(out).size+' bytes',digest);
  if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'zip_sha256='+digest+'\n');
}

module.exports={stage,entries,verifyRuntime,loadIconEditor,embedIcon};
if(require.main===module)main();
