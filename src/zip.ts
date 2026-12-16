import { unzipSync, Unzipped } from 'fflate';

/** Why a file could not be read. Shown to the user, so plain words. */
export class MapOpenError extends Error {}

const MAX_TOTAL_BYTES = 200 * 1024 * 1024; // uncompressed, guards against zip bombs
const MAX_ENTRIES = 20000;

export function sniff(bytes: Uint8Array): 'zip' | 'ole' | 'other' {
	if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) return 'zip';
	if (bytes.length >= 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return 'ole';
	return 'other';
}

/** Unzips only the parts a filter accepts, with size limits. */
export function openZip(bytes: Uint8Array, want: (name: string) => boolean): Unzipped {
	const kind = sniff(bytes);
	if (kind === 'ole') {
		throw new MapOpenError('This file uses an old XMind format (XMind 7 or earlier) or is password-protected. Open it in XMind and save it again.');
	}
	if (kind !== 'zip') throw new MapOpenError('This file is not an XMind mind map.');
	let total = 0;
	let count = 0;
	try {
		return unzipSync(bytes, {
			filter: (f) => {
				count++;
				if (count > MAX_ENTRIES) throw new MapOpenError('This file has too many parts to be a normal mind map.');
				if (!want(f.name)) return false;
				total += f.originalSize;
				if (total > MAX_TOTAL_BYTES) throw new MapOpenError('This mind map is larger than 200 MB when unpacked, so it was not imported.');
				return true;
			},
		});
	} catch (e) {
		if (e instanceof MapOpenError) throw e;
		throw new MapOpenError('This mind map file is damaged and could not be unpacked.');
	}
}

export function decodeUtf8(bytes: Uint8Array): string {
	return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
}
