// Minimal, dependency-free ZIP reader that runs entirely in the browser.
// It reads only the central directory and the entries you ask for, so even a
// multi-gigabyte Instagram export never has to be loaded into memory at once.

const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const CDIR_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

async function readSlice(blob, start, end) {
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

function u64(view, offset) {
  return Number(view.getBigUint64(offset, true));
}

export async function isZip(blob) {
  if (blob.size < 4) return false;
  const view = await readSlice(blob, 0, 4);
  return view.getUint32(0, true) === LOCAL_SIG;
}

/** Lists entries of a ZIP file: [{ name, method, compressedSize, size, localOffset }] */
export async function listEntries(blob) {
  const tailLen = Math.min(blob.size, 22 + 0xffff);
  const tailStart = blob.size - tailLen;
  const tail = await readSlice(blob, tailStart, blob.size);

  let eocd = -1;
  for (let i = tailLen - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === EOCD_SIG) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This does not look like a valid ZIP file.');

  let count = tail.getUint16(eocd + 10, true);
  let cdSize = tail.getUint32(eocd + 12, true);
  let cdOffset = tail.getUint32(eocd + 16, true);

  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const locPos = eocd - 20;
    if (locPos >= 0 && tail.getUint32(locPos, true) === ZIP64_LOCATOR_SIG) {
      const z64Offset = u64(tail, locPos + 8);
      const z64 = await readSlice(blob, z64Offset, z64Offset + 56);
      if (z64.getUint32(0, true) !== ZIP64_EOCD_SIG) throw new Error('Corrupt ZIP64 archive.');
      count = u64(z64, 32);
      cdSize = u64(z64, 40);
      cdOffset = u64(z64, 48);
    }
  }

  const cd = await readSlice(blob, cdOffset, cdOffset + cdSize);
  const decoder = new TextDecoder();
  const entries = [];
  let p = 0;
  for (let n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    if (cd.getUint32(p, true) !== CDIR_SIG) break;
    const method = cd.getUint16(p + 10, true);
    let compressedSize = cd.getUint32(p + 20, true);
    let size = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    let localOffset = cd.getUint32(p + 42, true);
    const name = decoder.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));

    // ZIP64 extended information extra field
    let e = p + 46 + nameLen;
    const extraEnd = e + extraLen;
    while (e + 4 <= extraEnd) {
      const id = cd.getUint16(e, true);
      const len = cd.getUint16(e + 2, true);
      if (id === 0x0001) {
        let q = e + 4;
        if (size === 0xffffffff) { size = u64(cd, q); q += 8; }
        if (compressedSize === 0xffffffff) { compressedSize = u64(cd, q); q += 8; }
        if (localOffset === 0xffffffff) { localOffset = u64(cd, q); }
      }
      e += 4 + len;
    }

    entries.push({ name, method, compressedSize, size, localOffset });
    p = extraEnd + commentLen;
  }
  return entries;
}

/** Reads one entry (from listEntries) and returns its contents as text. */
export async function readEntryText(blob, entry) {
  const header = await readSlice(blob, entry.localOffset, entry.localOffset + 30);
  if (header.getUint32(0, true) !== LOCAL_SIG) throw new Error(`Corrupt ZIP entry: ${entry.name}`);
  const dataStart = entry.localOffset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  const raw = blob.slice(dataStart, dataStart + entry.compressedSize);

  if (entry.method === 0) return raw.text();
  if (entry.method === 8) {
    const stream = raw.stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream).text();
  }
  throw new Error(`Unsupported compression method ${entry.method} in ${entry.name}`);
}
