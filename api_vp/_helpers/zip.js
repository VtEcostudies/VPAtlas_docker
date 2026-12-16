/*
  zip.js — build a small .zip archive in memory.

  Used by /mydata to hand a user one file holding several CSVs. Phones
  (iOS especially) handle one download far better than several in a row.
  Node's zlib has deflate and crc32, so a ZIP is just the PKWARE framing
  around them; this avoids adding an archive dependency for one route.

  Scope: deflated entries, UTF-8 names, no zip64. Fine while every entry
  and the whole archive stay under 4 GB, which a single user's records
  are nowhere near.

  zipBuffer([{ name: 'visits.csv', data: '...' }, ...]) → Buffer
*/
const zlib = require('zlib');

function dosDateTime(d) {
    return {
        time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
        date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
    };
}

function zipBuffer(files, when = new Date()) {
    const { time, date } = dosDateTime(when);
    const UTF8 = 0x0800;      // general-purpose flag bit 11: names are UTF-8
    const DEFLATE = 8;
    const parts = [];
    const central = [];
    let offset = 0;

    for (const f of files) {
        const name = Buffer.from(f.name, 'utf8');
        const raw = Buffer.isBuffer(f.data) ? f.data : Buffer.from(String(f.data), 'utf8');
        const crc = zlib.crc32(raw) >>> 0;
        const comp = zlib.deflateRawSync(raw);

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);   // local file header signature
        local.writeUInt16LE(20, 4);           // version needed (2.0)
        local.writeUInt16LE(UTF8, 6);
        local.writeUInt16LE(DEFLATE, 8);
        local.writeUInt16LE(time, 10);
        local.writeUInt16LE(date, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(comp.length, 18);
        local.writeUInt32LE(raw.length, 22);
        local.writeUInt16LE(name.length, 26);
        local.writeUInt16LE(0, 28);           // extra field length
        parts.push(local, name, comp);

        const cd = Buffer.alloc(46);
        cd.writeUInt32LE(0x02014b50, 0);      // central directory signature
        cd.writeUInt16LE(20, 4);              // version made by
        cd.writeUInt16LE(20, 6);              // version needed
        cd.writeUInt16LE(UTF8, 8);
        cd.writeUInt16LE(DEFLATE, 10);
        cd.writeUInt16LE(time, 12);
        cd.writeUInt16LE(date, 14);
        cd.writeUInt32LE(crc, 16);
        cd.writeUInt32LE(comp.length, 20);
        cd.writeUInt32LE(raw.length, 24);
        cd.writeUInt16LE(name.length, 28);
        // 30 extra len, 32 comment len, 34 disk no., 36 internal attrs,
        // 38 external attrs: all zero (Buffer.alloc zero-fills).
        cd.writeUInt32LE(offset, 42);         // offset of the local header
        central.push(cd, name);

        offset += local.length + name.length + comp.length;
    }

    const cdSize = central.reduce((n, b) => n + b.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);         // end of central directory
    end.writeUInt16LE(files.length, 8);       // entries on this disk
    end.writeUInt16LE(files.length, 10);      // entries total
    end.writeUInt32LE(cdSize, 12);
    end.writeUInt32LE(offset, 16);            // central directory offset
    return Buffer.concat([...parts, ...central, end]);
}

module.exports = { zipBuffer };
