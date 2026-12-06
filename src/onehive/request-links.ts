import { isAddress, zeroAddress, type Address } from 'viem';

export const REQUEST_PAYLOAD_LIMIT = 2048;
export const EXAMPLE_ACCOUNT = '0x1111111111111111111111111111111111111111';

export type RequestAction =
  | { action: 'proposal.create'; params: { title: string; link: string; amount: string; stable: false } }
  | { action: 'conviction.support' | 'conviction.withdraw'; params: { proposalId: string; amount: string } }
  | { action: 'decision.vote'; params: { voteId: string; supports: boolean } };

export type HoneyRequest = { v: 1; chainId: number; account: Address; expires?: number } & RequestAction;

const example = `honey request link decision.vote --from ${EXAMPLE_ACCOUNT} --vote 3 --supports yes`;
const invalid = `Invalid request link. Use a Honey app URL ending in /#/request/PAYLOAD or the payload alone. Create one with: ${example}`;
const tooLong = `Request link is too long. Use a payload of at most ${REQUEST_PAYLOAD_LIMIT} characters. Create a short request with: ${example}`;
export const expiryShape = 'Use Unix seconds or an ISO date or timestamp, for example 4102444800 or 2100-01-01T00:00:00Z.';
const uint256 = 2n ** 256n;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(invalid);
  return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, ...keys: string[]): void {
  if (Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) throw new Error(invalid);
}

function decimal(value: unknown, positive: boolean): string {
  const match = typeof value === 'string' && /^(0|[1-9]\d{0,58})(?:\.(\d{1,18}))?$/.exec(value);
  const units = match ? BigInt(match[1] + (match[2] ?? '').padEnd(18, '0')) : undefined;
  if (typeof value !== 'string' || units === undefined || units >= uint256 || (positive && units === 0n)) {
    throw new Error(`Invalid amount. Use a ${positive ? 'positive' : 'non-negative'} decimal string with at most 18 decimal places and within the token amount limit, for example 2.5.`);
  }
  return value;
}

function identifier(value: unknown, name: string): string {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,77})$/.test(value) || BigInt(value) >= uint256) {
    throw new Error(`Invalid ${name}. Use a decimal integer string within the uint256 range, for example 3.`);
  }
  return value;
}

export function requestUrl(value: unknown, appBase: boolean): URL {
  const scheme = appBase ? /^https?:\/\//i : /^(?:https?|ipfs):\/\//i;
  const url = typeof value === 'string' && scheme.test(value) && !/[\s\\]/.test(value) ? URL.parse(value) : null;
  if (!url?.hostname || (appBase && (url.username || url.password || url.href.includes('?') || url.href.includes('#')))) {
    throw new Error(appBase
      ? 'Invalid app URL. Use an HTTP(S) base URL without credentials, query, or fragment, for example https://preview.1hive.org.'
      : 'Invalid proposal link. Use an HTTP(S) or IPFS URL, for example https://example.org/forum/1.');
  }
  return url;
}

export function validateRequest(value: unknown, now = Math.floor(Date.now() / 1000)): HoneyRequest {
  const request = record(value);
  const { v, chainId, account, expires, action } = request;
  const hasExpiry = Object.hasOwn(request, 'expires');
  exactKeys(request, 'v', 'chainId', 'account', ...(hasExpiry ? ['expires'] : []), 'action', 'params');
  if (v !== 1) throw new Error('Invalid request version. Use v: 1.');
  if (typeof chainId !== 'number' || !Number.isSafeInteger(chainId) || chainId <= 0) {
    throw new Error('Invalid chain ID. Use a positive integer, for example 100.');
  }
  if (typeof account !== 'string' || !isAddress(account) || account === zeroAddress) {
    throw new Error(`Invalid account. Use a nonzero lowercase or checksummed address, for example ${EXAMPLE_ACCOUNT}.`);
  }
  if (hasExpiry && (typeof expires !== 'number' || !Number.isSafeInteger(expires))) throw new Error(`Invalid expiry. ${expiryShape}`);
  if (typeof action !== 'string' || !action.trim()) throw new Error(invalid);
  const body = validateAction(action, request.params);
  if (typeof expires === 'number' && now >= expires) {
    throw new Error(`Request link has expired. Set a future expiry, for example: ${example} --expires 4102444800`);
  }
  return { v, chainId, account, ...(typeof expires === 'number' ? { expires } : {}), ...body };
}

function validateAction(action: string, value: unknown): RequestAction {
  switch (action) {
    case 'proposal.create': {
      const params = record(value);
      exactKeys(params, 'title', 'link', 'amount', 'stable');
      const { title, link, amount, stable } = params;
      if (typeof title !== 'string' || !title.trim() || title.length > 160) {
        throw new Error('Invalid proposal title. Use 1–160 characters with some visible text, for example "Fixture signaling proposal".');
      }
      requestUrl(link, false);
      if (stable !== false) throw new Error('Invalid stable setting. Use stable: false.');
      return { action, params: { title, link: link as string, amount: decimal(amount, false), stable } };
    }
    case 'conviction.support':
    case 'conviction.withdraw': {
      const params = record(value);
      exactKeys(params, 'proposalId', 'amount');
      return { action, params: { proposalId: identifier(params.proposalId, 'proposal ID'), amount: decimal(params.amount, true) } };
    }
    case 'decision.vote': {
      const params = record(value);
      exactKeys(params, 'voteId', 'supports');
      if (typeof params.supports !== 'boolean') throw new Error('Invalid vote choice. Use a boolean, for example supports: true.');
      return { action, params: { voteId: identifier(params.voteId, 'vote ID'), supports: params.supports } };
    }
    default:
      throw new Error(`Unsupported request action. Use proposal.create, conviction.support, conviction.withdraw, or decision.vote. For example: ${example}`);
  }
}

export function encodeRequest(value: unknown, now?: number): string {
  const payload = Buffer.from(JSON.stringify(validateRequest(value, now)), 'utf8').toString('base64url');
  if (payload.length > REQUEST_PAYLOAD_LIMIT) throw new Error(tooLong);
  return payload;
}

export function decodeRequest(input: string, now?: number): HoneyRequest {
  const url = /^https?:\/\//i.test(input) ? URL.parse(input) : null;
  const prefix = '#/request/';
  const payload = url?.hash.startsWith(prefix) ? url.hash.slice(prefix.length) : input;
  if (payload.length > REQUEST_PAYLOAD_LIMIT) throw new Error(tooLong);
  if (!payload || /[^a-zA-Z0-9_-]/.test(payload)) throw new Error(invalid);
  const bytes = Buffer.from(payload, 'base64url');
  if (bytes.toString('base64url') !== payload) throw new Error(invalid);
  let parsed: unknown;
  try {
    const json = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    parsed = JSON.parse(json);
    // The top level and params use disjoint keys. Reject duplicates before
    // JSON.parse can silently replace an earlier value.
    const keys = [...json.matchAll(/"(?:[^"\\]|\\[\s\S])*"(\s*:)?/g)]
      .filter(match => match[1]).map(match => JSON.parse(match[0].slice(0, -match[1]!.length)));
    if (keys.length !== new Set(keys).size) throw new Error(invalid);
  } catch {
    throw new Error(invalid);
  }
  return validateRequest(parsed, now);
}
