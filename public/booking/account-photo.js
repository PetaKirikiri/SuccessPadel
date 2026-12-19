// Staff only. The draft never enters the customer record until Save photo.
export function setupProfilePhoto(account, save) {
  const trigger=account.querySelector('.account-photo');
  const edit=account.querySelector('.account-edit');
  const overview=account.querySelector('.account-overview');
  const panel=account.querySelector('#account-photo-editor');
  panel.innerHTML=`
    <video playsinline muted autoplay aria-label="Camera preview" hidden></video>
    <img alt="Photo preview" hidden>
    <div class="photo-actions">
      <button type="button" class="secondary" data-take>
        <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M3 6.5h4L9 4h6l2 2.5h4a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="4"/></svg>
        Take photo
      </button>
      <button type="button" class="secondary" data-upload>
        <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5"/></svg>
        Upload photo
      </button>
      <button type="button" class="primary" data-capture hidden>Capture</button>
      <button type="button" class="primary" data-save hidden>Save photo</button>
      <button type="button" class="account-link" data-cancel>Cancel</button>
    </div>
    <div class="balance-error" role="alert"></div>`;
  const video=panel.querySelector('video');
  const preview=panel.querySelector('img');
  const take=panel.querySelector('[data-take]');
  const upload=panel.querySelector('[data-upload]');
  const capture=panel.querySelector('[data-capture]');
  const submit=panel.querySelector('[data-save]');
  const cancel=panel.querySelector('[data-cancel]');
  const error=panel.querySelector('[role=alert]');
  let version=0, draft='', stream=null, picker;
  const isOpen=()=>!panel.hidden;
  function stopCamera() {
    if (stream) for (const track of stream.getTracks()) track.stop();
    stream=null;
    video.srcObject=null;
    video.hidden=capture.hidden=true;
    take.hidden=upload.hidden=false;
  }
  function busy(waiting) {
    panel.setAttribute('aria-busy',String(waiting));
    take.disabled=upload.disabled=submit.disabled=waiting;
  }
  function close(focus=true) {
    version++;
    stopCamera();
    busy(false);
    trigger.setAttribute('aria-expanded','false');
    panel.hidden=preview.hidden=submit.hidden=true;
    overview.inert=edit.disabled=trigger.disabled=cancel.disabled=false;
    picker?.remove();
    picker=null;
    preview.removeAttribute('src');
    draft=error.textContent='';
    if (focus) trigger.focus({preventScroll:true});
  }
  function showDraft(photo) {
    stopCamera();
    draft=photo;
    preview.src=photo;
    preview.hidden=submit.hidden=false;
    busy(false);
    submit.focus();
  }
  trigger.onclick=()=>{
    if (isOpen()) return close();
    trigger.setAttribute('aria-expanded','true');
    panel.hidden=false;
    overview.inert=edit.disabled=true;
    take.focus();
  };
  cancel.onclick=()=>close();
  window.addEventListener('pagehide',()=>{if (isOpen()) close(false);});
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden && !video.hidden) close(false);
  });

  function pick(camera) {
    const request=++version;
    error.textContent='';
    picker?.remove();
    const input=document.createElement('input');
    picker=input;
    input.type='file';
    input.hidden=true;
    input.accept='image/*';
    if (camera) input.setAttribute('capture','environment');
    input.onchange=async()=>{
      const file=input.files[0];
      input.remove();
      if (!file || request!==version) return;
      busy(true);
      try {
        const photo=await customerPhotoFromFile(file);
        if (request===version) showDraft(photo);
      } catch (failure) {
        if (request!==version) return;
        busy(false);
        error.textContent=failure.message;
      }
    };
    panel.append(input);
    input.click();
  }
  upload.onclick=()=>pick(false);
  take.onclick=async()=>{
    // Use the device camera on mobile, and a live viewfinder for webcams.
    if ('capture' in document.createElement('input') && navigator.maxTouchPoints>0) return pick(true);
    const request=++version;
    error.textContent='';
    busy(true);
    try {
      const camera=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      if (request!==version || document.hidden) {
        camera.getTracks().forEach(track=>track.stop());
        if (request===version) close(false);
        return;
      }
      stream=camera;
      video.srcObject=camera;
      video.hidden=capture.hidden=false;
      preview.hidden=submit.hidden=take.hidden=upload.hidden=true;
      capture.disabled=true;
      await video.play();
      if (request!==version) return;
      capture.disabled=false;
      capture.focus();
    } catch (failure) {
      if (request!==version) return;
      stopCamera();
      busy(false);
      preview.hidden=submit.hidden=!draft;
      error.textContent=failure.name==='NotAllowedError'?'Allow camera access or upload a photo.':'Camera unavailable. Upload a photo.';
    }
  };
  capture.onclick=()=>{
    try {
      showDraft(customerPhotoFromSource(video));
      error.textContent='';
    } catch (failure) {
      error.textContent=failure.message;
    }
  };
  submit.onclick=async()=>{
    if (!draft || submit.disabled) return;
    const request=++version;
    error.textContent='';
    busy(true);
    cancel.disabled=trigger.disabled=true;
    try {
      await save(draft);
      if (request===version) close();
    } catch (failure) {
      if (request!==version) return;
      busy(false);
      cancel.disabled=trigger.disabled=false;
      error.textContent=failure.message || 'Could not save photo.';
    }
  };
  return {close,isOpen};
}
