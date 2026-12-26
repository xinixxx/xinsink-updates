'use strict';
const fs=require('node:fs');
const {readPackage,compareVersions}=require('./update-package.cjs');
const publicKey=require('./update-key.cjs');
const bytes=fs.readFileSync('xinsink-win-x64.xup');
const {version,files}=readPackage(bytes,publicKey);

async function checkLive(repo) {
  const path=require('node:path');
  const {setTimeout:delay}=require('node:timers/promises');
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'xinsink-check-'));
  const client=path.join(dir,'github-feed.cjs');
  try {
    // Only the already verified local app supplies executable code.
    fs.writeFileSync(client,files.get('github-feed.cjs'),{flag:'wx'});
    const {fetchRelease}=require(client);
    for(let attempt=1;attempt<=3;attempt++) {
      try {
        // Omitting publicKey disables fallback to the repository root.
        const release=await fetchRelease(repo);
        if(release.version!==version)throw Error('최신 릴리스의 버전이 일치하지 않습니다.');
        const remote=await release.download();
        if(readPackage(remote,publicKey).version!==version||!bytes.equals(remote))
          throw Error('공개된 파일과 서명된 원본이 다릅니다.');
        console.log('Verified v'+version, remote.length+' bytes', require('node:crypto').createHash('sha256').update(remote).digest('hex'));
        return;
      } catch(error) {
        if(attempt===3)throw error;
        console.warn(error.message);
        await delay(5000*attempt);
      }
    }
  } finally {
    fs.rmSync(client,{force:true});
    fs.rmdirSync(dir);
  }
}

if(process.argv[2]==='--check-live'){
  checkLive(process.env.GITHUB_REPOSITORY).catch(error=>{ console.error(error.message); process.exitCode=1; });
}else{
  const existing=process.argv[2]?JSON.parse(fs.readFileSync(process.argv[2],'utf8')):[];
  const tags=existing.filter(r=>!r.isDraft&&!r.isPrerelease&&/^v\d+\.\d+\.\d+$/.test(r.tagName));
  if(tags.some(r=>compareVersions(version,r.tagName.slice(1))<0))throw Error('더 최신 버전이 이미 게시되어 있습니다.');
  console.log(tags.some(r=>r.tagName==='v'+version)?'skip':'v'+version);
}

