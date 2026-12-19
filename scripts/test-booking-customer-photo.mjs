import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const script = readFileSync(new URL('../public/booking/customer-photo.js',import.meta.url),'utf8');
const photo = 'data:image/jpeg;base64,'+Buffer.from('thumbnail').toString('base64');
const file = {type:'image/jpeg',size:4000000};

function browser({decodeError=false,encode=()=>photo}={}) {
  const draws=[], qualities=[], revoked=[], created=[];
  const ctx = {
    fillRect(){},
    drawImage(...args){ draws.push(args); },
  };
  const canvas = {
    getContext(type){ assert.equal(type,'2d'); return ctx; },
    toDataURL(type,quality){
      assert.equal(type,'image/jpeg');
      qualities.push(quality);
      return encode(quality);
    },
  };
  const runtime = {
    document:{createElement(tag){ assert.equal(tag,'canvas'); return canvas; }},
    URL:{
      createObjectURL(value){created.push(value);return 'blob:customer';},
      revokeObjectURL(url){revoked.push(url);},
    },
    Image:class {
      async decode(){
        assert.equal(this.src,'blob:customer');
        if (decodeError) throw Error('decode failed');
        // A portrait photo with dimensions reported after orientation.
        this.naturalWidth=3024;
        this.naturalHeight=4032;
      }
    },
  };
  const {customerPhotoFromFile,customerPhotoFromSource} = vm.runInNewContext(script+
    '\n({customerPhotoFromFile,customerPhotoFromSource})',runtime);
  return {customerPhotoFromFile,customerPhotoFromSource,draws,qualities,revoked,created,canvas};
}

test('uploads use the decoded image orientation and discard the original',async()=>{
  const b=browser();
  assert.equal(await b.customerPhotoFromFile(file),photo);
  assert.deepEqual(b.created,[file]);
  assert.deepEqual(b.draws[0].slice(1),[0,504,3024,3024,0,0,144,144]);
  assert.deepEqual([b.canvas.width,b.canvas.height],[144,144]);
  assert.deepEqual(b.revoked,['blob:customer']);
});

test('camera uses the current video frame, independent of preview dimensions',()=>{
  const b=browser();
  const video={videoWidth:1920,videoHeight:1080,width:220,height:220,readyState:2};
  assert.equal(b.customerPhotoFromSource(video),photo);
  assert.deepEqual(b.draws[0],[video,420,0,1080,1080,0,0,144,144]);
  assert.throws(()=>b.customerPhotoFromSource({...video,readyState:1}),/unavailable/);
  assert.throws(()=>b.customerPhotoFromSource({...video,videoWidth:0}),/unavailable/);
  assert.throws(()=>b.customerPhotoFromSource({naturalWidth:12000,naturalHeight:9000}),/smaller/);
  assert.equal(b.draws.length,1);
});

test('uploads reject empty, oversized and unsupported files before decoding',async()=>{
  const b=browser();
  await assert.rejects(b.customerPhotoFromFile(null),/Choose/);
  await assert.rejects(b.customerPhotoFromFile({...file,size:0}),/Choose/);
  await assert.rejects(b.customerPhotoFromFile({...file,size:20*1024*1024+1}),/20 MB/);
  await assert.rejects(b.customerPhotoFromFile({...file,type:'image/svg+xml',name:'bad.jpg'}),/Choose/);
  await assert.rejects(b.customerPhotoFromFile({...file,type:'application/pdf'}),/Choose/);
  assert.equal(b.created.length,0);
  assert.equal(b.draws.length,0);
});

test('mobile files with missing MIME type use extension and still require a valid decode',async()=>{
  const mobile={...file,type:'',name:'IMG_1234.HEIC'};
  assert.equal(await browser().customerPhotoFromFile(mobile),photo);
  const b=browser({decodeError:true});
  await assert.rejects(b.customerPhotoFromFile(mobile),/readable/);
  assert.deepEqual(b.revoked,['blob:customer']);
  assert.equal(b.draws.length,0);
});

test('high-detail photos retry at lower quality and reject oversized or non-JPEG output',async()=>{
  const large='data:image/jpeg;base64,'+Buffer.alloc(16*1024).toString('base64');
  const b=browser({encode:q=>q>0.7?large:photo});
  assert.equal(await b.customerPhotoFromFile(file),photo);
  assert.ok(b.qualities[1]<b.qualities[0]);
  for (const bad of [large,'data:,','data:image/png;base64,AAAA']) {
    const failed=browser({encode:()=>bad});
    await assert.rejects(failed.customerPhotoFromFile(file),/process photo/);
    assert.deepEqual(failed.revoked,['blob:customer']);
  }
});
