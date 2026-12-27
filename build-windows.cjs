'use strict';
// This runs in a fresh Windows checkout of the public update repository.
// Only files from the authenticated XUP are allowed inside the application.
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const setup='xinsink-Windows-x64-Setup.exe';

function stage(appDir,bytes,readPackage,publicKey){
  const signed=readPackage(bytes,publicKey);
  const {files}=signed;
  for(const name of ['bootstrap.cjs','updater.cjs','update-key.cjs','update-package.cjs','github-feed.cjs',
                     'project-files.cjs','icon.ico','icon.png','ui/splash.html']){
    if(!files.get(name)?.length)throw Error('Missing application file '+name);
  }
  if(files.get('update-key.cjs').toString('utf8').trim()!=='module.exports='+JSON.stringify(publicKey)+';')
    throw Error('Bundled updater does not use the release key');
  fs.mkdirSync(appDir); // Never merge a release into stale files.
  fs.mkdirSync(path.join(appDir,'ui'));
  for(const [name,content] of files)fs.writeFileSync(path.join(appDir,name),content,{flag:'wx'});
  return signed;
}

function verifyBundle(dir,{files,version}){
  const asar=require('@electron/asar');
  const icon='xinsink-project.ico';
  if(!fs.readFileSync(path.join(dir,'resources',icon)).equals(fs.readFileSync(icon)))
    throw Error('The installed .oto icon does not match the project icon');
  const packed=path.join(dir,'resources','app.asar');
  const names=asar.listPackage(packed).map(n=>n.slice(1).replaceAll('\\','/')).filter(n=>n!=='ui');
  if(names.length!==files.size||names.some(n=>!files.has(n)))throw Error('Unexpected ASAR file list');
  for(const [name,source] of files){
    const bytes=asar.extractFile(packed,name);
    if(name==='package.json'){
      // The packager normalizes this file and drops contributor metadata.
      const app=JSON.parse(bytes);
      if(app.name!=='xinsink'||app.version!==version||app.main!=='bootstrap.cjs')throw Error('Invalid installed manifest');
    }else if(!source.equals(bytes))throw Error('Changed application file '+name);
  }
  const locales=fs.readdirSync(path.join(dir,'locales')).filter(n=>n.endsWith('.pak')).sort();
  if(locales.join(',')!=='en-US.pak,ja.pak,ko.pak')throw Error('Unexpected locale packs');
  for(const file of ['xinsink.exe','LICENSE.electron.txt','LICENSES.chromium.html','resources.pak','icudtl.dat','ffmpeg.dll']){
    if(!fs.statSync(path.join(dir,file)).size)throw Error('Missing Windows component '+file);
  }
}

function main(){
  const {readPackage}=require('./update-package.cjs');
  const signed=stage('app',fs.readFileSync('xinsink-win-x64.xup'),readPackage,require('./update-key.cjs'));
  const output=path.join('build',setup);
  if(fs.existsSync(output))throw Error('Installer already exists');
  execFileSync(process.execPath,[require.resolve('electron-builder/cli.js'),'--win','nsis','--x64','--publish','never'],{stdio:'inherit'});
  verifyBundle('build/win-unpacked',signed);
  const digest=createHash('sha256').update(fs.readFileSync(output)).digest('hex');
  console.log('Verified xinsink',signed.version,setup,digest);
  if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'setup_sha256='+digest+'\nversion='+signed.version+'\n');
}
module.exports={stage,verifyBundle,setup};
if(require.main===module)main();
