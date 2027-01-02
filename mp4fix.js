'use strict';

// Merapikan MP4 hasil rekaman iPhone.
// MediaRecorder menulis MP4 terpotong-potong (fragmented) tanpa durasi, dan jam
// gambar serta suaranya bisa mulai dari titik berbeda (misalnya lama HP menyala),
// sehingga video beberapa detik terbaca berjam-jam. Di sini isi gambar dan suara
// disalin apa adanya (tanpa kompres ulang) ke MP4 biasa yang mulai dari detik 0.

// Selisih waktu di atas ini pasti salah jam, bukan jeda rekaman sungguhan.
const MP4_MAX_GAP = 60;

function mp4Boxes(dv, start, end) {
  const out = [];
  let p = start;
  while (p + 8 <= end) {
    let size = dv.getUint32(p);
    let head = 8;
    if (size === 1) {
      size = Number(dv.getBigUint64(p + 8));
      head = 16;
    } else if (size === 0) size = end - p;
    if (size < head) break;
    const type = String.fromCharCode(dv.getUint8(p + 4), dv.getUint8(p + 5), dv.getUint8(p + 6), dv.getUint8(p + 7));
    out.push({ type, start: p, body: p + head, end: Math.min(p + size, end) });
    p += size;
  }
  return out;
}

function mp4Parse(buf) {
  const dv = new DataView(buf);
  const u32 = (p) => dv.getUint32(p);
  const kids = (b) => mp4Boxes(dv, b.body, b.end);
  const find = (b, ...path) => path.reduce((cur, type) => cur && kids(cur).find((k) => k.type === type), b);
  const top = mp4Boxes(dv, 0, buf.byteLength);
  const moov = top.find((b) => b.type === 'moov');
  if (!moov) return null;
  const mvhd = find(moov, 'mvhd');
  const long = (b) => dv.getUint8(b.body) === 1; // versi 1: waktu 64 bit
  const movieScale = u32(mvhd.body + (long(mvhd) ? 20 : 12));
  const movieDuration = long(mvhd) ? Number(dv.getBigUint64(mvhd.body + 24)) : u32(mvhd.body + 16);

  const tracks = kids(moov)
    .filter((b) => b.type === 'trak')
    .map((trak) => {
      const tkhd = find(trak, 'tkhd');
      const mdhd = find(trak, 'mdia', 'mdhd');
      const minf = find(trak, 'mdia', 'minf');
      const t = {
        id: u32(tkhd.body + (long(tkhd) ? 20 : 12)),
        tkhd,
        hdlr: find(trak, 'mdia', 'hdlr'),
        media: kids(minf).filter((b) => b.type !== 'stbl'),
        scale: u32(mdhd.body + (long(mdhd) ? 20 : 12)),
        lang: dv.getUint16(mdhd.body + (long(mdhd) ? 32 : 20)),
        stsd: find(minf, 'stbl', 'stsd'),
        samples: [],
        empty: 0,
        mediaTime: 0,
      };
      t.kind = String.fromCharCode(...new Uint8Array(buf, t.hdlr.body + 8, 4));
      const elst = find(trak, 'edts', 'elst');
      if (elst) {
        const v1 = long(elst);
        const n = u32(elst.body + 4);
        for (let i = 0, p = elst.body + 8; i < n; i++, p += v1 ? 20 : 12) {
          const dur = v1 ? Number(dv.getBigUint64(p)) : u32(p);
          const mt = v1 ? Number(dv.getBigInt64(p + 8)) : dv.getInt32(p + 4);
          if (mt !== -1) {
            t.mediaTime = mt;
            break;
          }
          t.empty += dur / movieScale;
        }
      }
      readSampleTable(t, find(minf, 'stbl'));
      return t;
    });

  function readSampleTable(t, stbl) {
    const box = {};
    kids(stbl).forEach((b) => (box[b.type] = b));
    if (!box.stsz || !u32(box.stsz.body + 8)) return;
    const fixed = u32(box.stsz.body + 4);
    const count = u32(box.stsz.body + 8);
    const expand = (b, read) => {
      const list = [];
      if (b) for (let i = 0, n = u32(b.body + 4), p = b.body + 8; i < n; i++, p += 8) for (let k = u32(p); k > 0; k--) list.push(read(p + 4));
      return list;
    };
    const deltas = expand(box.stts, u32);
    const ctts = expand(box.ctts, (p) => dv.getInt32(p));
    const sync = box.stss ? new Set() : null;
    if (sync) for (let i = 0, n = u32(box.stss.body + 4); i < n; i++) sync.add(u32(box.stss.body + 8 + i * 4));
    const co = box.stco || box.co64;
    const nChunks = u32(co.body + 4);
    const nStsc = u32(box.stsc.body + 4);
    let dts = 0;
    let s = 0;
    let e = 0;
    for (let c = 0; c < nChunks; c++) {
      const entry = (i) => box.stsc.body + 8 + i * 12;
      while (e + 1 < nStsc && u32(entry(e + 1)) <= c + 1) e++;
      let off = box.stco ? u32(co.body + 8 + c * 4) : Number(dv.getBigUint64(co.body + 8 + c * 8));
      for (let k = u32(entry(e) + 4); k > 0 && s < count; k--, s++) {
        const size = fixed || u32(box.stsz.body + 12 + s * 4);
        t.samples.push({ off, size, dts, dur: deltas[s] || 0, cts: ctts[s] || 0, key: !sync || sync.has(s + 1), desc: u32(entry(e) + 8) });
        off += size;
        dts += deltas[s] || 0;
      }
    }
  }

  const trex = {};
  const mvex = find(moov, 'mvex');
  if (mvex) kids(mvex).filter((b) => b.type === 'trex').forEach((b) => (trex[u32(b.body + 4)] = [8, 12, 16, 20].map((o) => u32(b.body + o))));

  top.filter((b) => b.type === 'moof').forEach((moof) => {
    let dataEnd = moof.start;
    kids(moof).filter((b) => b.type === 'traf').forEach((traf) => {
      const parts = kids(traf);
      const tfhd = parts.find((b) => b.type === 'tfhd');
      const t = tracks.find((x) => x.id === u32(tfhd.body + 4));
      if (!t) return;
      const flags = u32(tfhd.body) & 0xffffff;
      let p = tfhd.body + 8;
      let base = flags & 0x20000 ? moof.start : dataEnd;
      if (flags & 1) {
        base = Number(dv.getBigUint64(p));
        p += 8;
      }
      const def = (trex[t.id] || [1, 0, 0, 0]).slice();
      [2, 8, 16, 32].forEach((bit, i) => {
        if (flags & bit) {
          def[i] = u32(p);
          p += 4;
        }
      });
      const tfdt = parts.find((b) => b.type === 'tfdt');
      const last = t.samples[t.samples.length - 1];
      let dts = tfdt ? (long(tfdt) ? Number(dv.getBigUint64(tfdt.body + 4)) : u32(tfdt.body + 4)) : last ? last.dts + last.dur : 0;
      let off = base;
      parts.filter((b) => b.type === 'trun').forEach((trun) => {
        const f = u32(trun.body) & 0xffffff;
        let q = trun.body + 8;
        if (f & 1) {
          off = base + dv.getInt32(q);
          q += 4;
        }
        let first = null;
        if (f & 4) {
          first = u32(q);
          q += 4;
        }
        const next = (bit, fallback) => {
          if (!(f & bit)) return fallback;
          q += 4;
          return u32(q - 4);
        };
        for (let i = 0, n = u32(trun.body + 4); i < n; i++) {
          const dur = next(0x100, def[1]);
          const size = next(0x200, def[2]);
          const sf = next(0x400, i === 0 && first !== null ? first : def[3]);
          const cts = next(0x800, 0) | 0;
          // Potongan terakhir yang tidak utuh dilewati.
          if (size && off + size <= buf.byteLength) t.samples.push({ off, size, dts, dur, cts, key: !(sf & 0x10000), desc: def[0] });
          off += size;
          dts += dur;
        }
      });
      dataEnd = off;
    });
  });
  return { dv, tracks, fragmented: !!mvex, duration: movieDuration / movieScale, movieScale };
}

// Menyusun ulang waktu: tiap track mulai dari 0 dan lompatan jam yang salah dibuang.
function mp4Retime(t) {
  const s = t.samples;
  const typical = s.map((x) => x.dur).filter(Boolean).sort((a, b) => a - b)[Math.floor(s.length / 2)] || Math.round(t.scale / 30);
  const delay = (s[0].dts - t.mediaTime) / t.scale;
  t.start = t.empty + Math.max(0, delay);
  t.trim = delay < 0 && delay > -1 ? Math.round(-delay * t.scale) : 0;
  let dts = 0;
  let jumped = false;
  const origin = s.map((x) => x.dts);
  s.forEach((x, i) => {
    let dur = i + 1 < s.length ? origin[i + 1] - origin[i] : x.dur;
    if (dur < 0 || dur > MP4_MAX_GAP * t.scale) {
      dur = typical;
      jumped = true;
    }
    x.dts = dts;
    x.dur = dur;
    dts += dur;
  });
  t.length = dts;
  return jumped;
}

function mp4Write(buf, movie, tracks) {
  const bytes = (b) => new Uint8Array(buf, b.start, b.end - b.start);
  const concat = (parts) => {
    const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
    let p = 0;
    parts.forEach((x) => {
      out.set(x, p);
      p += x.length;
    });
    return out;
  };
  const words = (list) => {
    const out = new DataView(new ArrayBuffer(list.length * 4));
    list.forEach((v, i) => out.setUint32(i * 4, v >>> 0));
    return new Uint8Array(out.buffer);
  };
  const text = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  const box = (type, ...parts) => {
    const body = concat(parts);
    return concat([words([body.length + 8]), text(type), body]);
  };
  const runs = (values) => {
    const out = [];
    values.forEach((v) => {
      if (out.length && out[out.length - 1] === v) out[out.length - 2] += 1;
      else out.push(1, v);
    });
    return words([0, out.length / 2, ...out]);
  };
  const scale = movie.movieScale;
  const total = Math.max(...tracks.map((t) => t.offset + (t.length - t.trim) / t.scale));

  // Potongan ±1 detik per track, diselang-seling agar lancar diputar.
  const chunks = [];
  tracks.forEach((t) => {
    t.chunks = [];
    t.samples.forEach((s) => {
      const sec = Math.floor(t.offset + s.dts / t.scale);
      let c = t.chunks[t.chunks.length - 1];
      if (!c || c.sec !== sec || c.desc !== s.desc) {
        c = { sec, desc: s.desc, samples: [] };
        t.chunks.push(c);
        chunks.push(c);
      }
      c.samples.push(s);
    });
  });
  chunks.sort((a, b) => a.sec - b.sec);

  const trak = (t) => {
    const tkhd = bytes(t.tkhd).slice();
    const dv = new DataView(tkhd.buffer);
    const shown = Math.round((t.offset + (t.length - t.trim) / t.scale) * scale);
    if (tkhd[8] === 1) dv.setBigUint64(36, BigInt(shown));
    else dv.setUint32(28, shown);
    const edits = [];
    if (t.offset > 0) edits.push(Math.round(t.offset * scale), -1, 0x10000);
    edits.push(Math.round(((t.length - t.trim) / t.scale) * scale), t.trim, 0x10000);
    const stbl = [bytes(t.stsd), box('stts', runs(t.samples.map((s) => s.dur)))];
    if (t.samples.some((s) => s.cts)) {
      const ctts = box('ctts', runs(t.samples.map((s) => s.cts)));
      if (t.samples.some((s) => s.cts < 0)) ctts[8] = 1;
      stbl.push(ctts);
    }
    if (t.samples.some((s) => !s.key)) {
      const keys = [];
      t.samples.forEach((s, i) => s.key && keys.push(i + 1));
      stbl.push(box('stss', words([0, keys.length, ...keys])));
    }
    stbl.push(
      box('stsc', words([0, t.chunks.length, ...t.chunks.flatMap((c, i) => [i + 1, c.samples.length, c.desc])])),
      box('stsz', words([0, 0, t.samples.length, ...t.samples.map((s) => s.size)])),
      box('stco', words([0, t.chunks.length, ...t.chunks.map((c) => c.pos || 0)]))
    );
    return box(
      'trak',
      tkhd,
      box('edts', box('elst', words([0, edits.length / 3, ...edits]))),
      box(
        'mdia',
        box('mdhd', words([0, 0, 0, t.scale, t.length, t.lang << 16])),
        bytes(t.hdlr),
        box('minf', ...t.media.map(bytes), box('stbl', ...stbl))
      )
    );
  };
  const moov = () =>
    box(
      'moov',
      box('mvhd', words([0, 0, 0, scale, Math.round(total * scale), 0x10000, 0x1000000, 0, 0, 0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000, 0, 0, 0, 0, 0, 0, Math.max(...tracks.map((t) => t.id)) + 1])),
      ...tracks.map(trak)
    );

  const ftyp = box('ftyp', text('isom'), words([512]), text('isomiso2mp41mp42'));
  let pos = ftyp.length + moov().length + 8;
  const dataStart = pos;
  const data = [];
  chunks.forEach((c) => {
    c.pos = pos;
    c.samples.forEach((s) => {
      data.push(new Uint8Array(buf, s.off, s.size));
      pos += s.size;
    });
  });
  return [ftyp, moov(), words([pos - dataStart + 8]), text('mdat'), ...data];
}

// Mengembalikan { blob, info }. Bila file bukan MP4 atau tidak dikenali, blob asli
// dikembalikan utuh supaya rekaman tidak pernah hilang.
async function fixMp4(blob) {
  try {
    const buf = await blob.arrayBuffer();
    const movie = mp4Parse(buf);
    const tracks = movie ? movie.tracks.filter((t) => t.samples.length) : [];
    if (!tracks.length) return { blob, info: null };
    const jumped = tracks.map(mp4Retime).some(Boolean);
    const first = Math.min(...tracks.map((t) => t.start));
    tracks.forEach((t) => {
      const diff = t.start - first;
      t.offset = diff > MP4_MAX_GAP ? 0 : diff;
    });
    const seconds = Math.max(...tracks.map((t) => t.length / t.scale));
    const video = tracks.find((t) => t.kind === 'vide');
    const info = { seconds };
    if (video) {
      info.fps = (video.samples.length * video.scale) / video.length;
      info.longestGap = Math.max(...video.samples.map((s) => s.dur)) / video.scale;
    }
    if (!movie.fragmented && !jumped && movie.duration < seconds + MP4_MAX_GAP) return { blob, info };
    return { blob: new Blob(mp4Write(buf, movie, tracks), { type: blob.type || 'video/mp4' }), info };
  } catch (e) {
    return { blob, info: null };
  }
}
