// Match the centered, square profile preview. Only the re-encoded pixels enter the roster.
function customerPhotoFromSource(source) {
  const width = source?.videoWidth ?? source?.naturalWidth;
  const height = source?.videoHeight ?? source?.naturalHeight;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1 ||
      (source.videoWidth !== undefined && source.readyState < 2)) {
    throw Error('Photo unavailable. Try again.');
  }
  if (width * height > 64000000) throw Error('Choose a smaller photo.');

  const size = 144;
  const side = Math.min(width,height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('Photo unavailable. Try again.');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0,0,size,size);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source,(width-side)/2,(height-side)/2,side,side,0,0,size,size);

  // Every staff session loads the whole roster. Bound each photo to <16 KiB.
  const prefix = 'data:image/jpeg;base64,';
  for (const quality of [0.82,0.7,0.55,0.4]) {
    const data = canvas.toDataURL('image/jpeg',quality);
    if (data.startsWith(prefix) && data.length > prefix.length &&
        (data.length-prefix.length)*3/4 < 16*1024) return data;
  }
  throw Error('Could not process photo. Try another photo.');
}

async function customerPhotoFromFile(file) {
  const unreadable = 'Choose a readable JPG, PNG or WebP photo.';
  if (!file?.size || !(file.type ? /^image\/(?:jpeg|png|webp|avif|heic|heif)$/i.test(file.type)
                                 : /\.(?:jpe?g|png|webp|avif|heic|heif)$/i.test(file.name))) {
    throw Error(unreadable);
  }
  if (file.size > 20*1024*1024) throw Error('Choose a photo up to 20 MB.');

  // The native image decoder applies EXIF orientation before reporting natural dimensions.
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode().catch(()=>{ throw Error(unreadable); });
    return customerPhotoFromSource(image);
  } finally {
    URL.revokeObjectURL(url);
  }
}
