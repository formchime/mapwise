import { HttpPost } from './types';

/** Polar API version pinned for every license request (unversioned requests change behaviour on 2027-01-11). */
export const POLAR_VERSION = '2026-10';
export const POLAR_HEADERS: Record<string, string> = { 'Polar-Version': POLAR_VERSION };

export interface RawRequest { url: string; method: string; contentType: string; body: string; headers: Record<string, string>; throw: boolean }
export type RawRequester = (req: RawRequest) => Promise<{ status: number; json: unknown }>;

/** Builds the HttpPost used by LicenseManager. Pure (the requester is injected), so the header is unit-tested. */
export function makePolarPost(request: RawRequester): HttpPost {
	return async (url, body) => request({ url, method: 'POST', contentType: 'application/json', body: JSON.stringify(body), headers: { ...POLAR_HEADERS }, throw: false });
}
