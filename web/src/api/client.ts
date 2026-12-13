import type { components } from './schema';

export type Item = components['schemas']['Item'];
export type ItemInput = components['schemas']['ItemInput'];
export type ItemStatus = components['schemas']['ItemStatus'];
export type ItemKind = components['schemas']['ItemKind'];
export type ItemType = components['schemas']['ItemType'];
export type FieldDef = components['schemas']['FieldDef'];
export type Specs = components['schemas']['Specs'];
export type Purchase = components['schemas']['Purchase'];
export type PurchaseDetail = components['schemas']['PurchaseDetail'];
export type PurchaseInput = components['schemas']['PurchaseInput'];
export type Build = components['schemas']['Build'];
export type BuildDetail = components['schemas']['BuildDetail'];
export type BuildInput = components['schemas']['BuildInput'];
export type BuildStatus = components['schemas']['BuildStatus'];
export type Sale = components['schemas']['Sale'];
export type SaleInput = components['schemas']['SaleInput'];
export type Summary = components['schemas']['Summary'];
export type Comp = components['schemas']['Comp'];
export type CompInput = components['schemas']['CompInput'];
export type CompQuery = components['schemas']['CompQuery'];
export type CompHit = components['schemas']['CompHit'];
export type PriceCheck = components['schemas']['PriceCheck'];
export type PriceType = components['schemas']['PriceType'];
export type Stats = components['schemas']['Stats'];
export type Listing = components['schemas']['Listing'];
export type ListingInput = components['schemas']['ListingInput'];
export type ListingItem = components['schemas']['ListingItem'];
export type ListingItemInput = components['schemas']['ListingItemInput'];
export type ListingStatus = components['schemas']['ListingStatus'];
export type ConvertInput = components['schemas']['ConvertInput'];
export type ConvertResult = components['schemas']['ConvertResult'];

const TOKEN_KEY = 'inventory.token';
const URL_KEY = 'inventory.apiUrl';

export const storedToken = (): string => localStorage.getItem(TOKEN_KEY) ?? '';
export const saveToken = (t: string) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));
export const apiUrl = (): string =>
  (localStorage.getItem(URL_KEY) || import.meta.env.VITE_API_URL || 'http://localhost:8787').replace(/\/+$/, '');
export const saveApiUrl = (u: string) => (u ? localStorage.setItem(URL_KEY, u.trim()) : localStorage.removeItem(URL_KEY));

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(apiUrl() + path, {
      method,
      headers: {
        Authorization: `Bearer ${storedToken()}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'network', `Cannot reach the API at ${apiUrl()}`);
  }
  if (res.status === 401) {
    onUnauthorized();
    throw new ApiError(401, 'unauthorized', 'Token rejected');
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  summary: () => request<Summary>('GET', '/summary'),
  itemTypes: () => request<ItemType[]>('GET', '/item-types'),
  items: (f: { status?: string; q?: string; purchase_id?: number; kind?: string } = {}) => {
    const p = new URLSearchParams();
    if (f.status) p.set('status', f.status);
    if (f.q) p.set('q', f.q);
    if (f.kind) p.set('kind', f.kind);
    if (f.purchase_id !== undefined) p.set('purchase_id', String(f.purchase_id));
    return request<Item[]>('GET', `/items${p.size ? `?${p}` : ''}`);
  },
  createItem: (b: ItemInput) => request<Item>('POST', '/items', b),
  updateItem: (id: number, b: ItemInput) => request<Item>('PATCH', `/items/${id}`, b),
  deleteItem: (id: number) => request<void>('DELETE', `/items/${id}`),
  builds: (status?: BuildStatus) => request<Build[]>('GET', `/builds${status ? `?status=${status}` : ''}`),
  build: (id: number) => request<BuildDetail>('GET', `/builds/${id}`),
  createBuild: (b: BuildInput) => request<BuildDetail>('POST', '/builds', b),
  updateBuild: (id: number, b: BuildInput) => request<BuildDetail>('PATCH', `/builds/${id}`, b),
  deleteBuild: (id: number) => request<void>('DELETE', `/builds/${id}`),
  purchases: () => request<Purchase[]>('GET', '/purchases'),
  purchase: (id: number) => request<PurchaseDetail>('GET', `/purchases/${id}`),
  createPurchase: (b: PurchaseInput) => request<PurchaseDetail>('POST', '/purchases', b),
  updatePurchase: (id: number, b: PurchaseInput) => request<PurchaseDetail>('PATCH', `/purchases/${id}`, b),
  deletePurchase: (id: number) => request<void>('DELETE', `/purchases/${id}`),
  listings: (f: { status?: string; kind?: string; source?: string; q?: string; max_ask_cents?: number } = {}) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== '') p.set(k, String(v));
    return request<Listing[]>('GET', `/listings${p.size ? `?${p}` : ''}`);
  },
  listing: (id: number) => request<Listing>('GET', `/listings/${id}`),
  createListing: (b: ListingInput) => request<Listing>('POST', '/listings', b),
  updateListing: (id: number, b: ListingInput) => request<Listing>('PATCH', `/listings/${id}`, b),
  deleteListing: (id: number) => request<void>('DELETE', `/listings/${id}`),
  convertListing: (id: number, b: ConvertInput) => request<ConvertResult>('POST', `/listings/${id}/purchase`, b),
  priceCheck: (q: CompQuery) => request<PriceCheck>('POST', '/comps/estimate', q),
  createComp: (b: CompInput) => request<Comp>('POST', '/comps', b),
  updateComp: (id: number, b: CompInput) => request<Comp>('PATCH', `/comps/${id}`, b),
  deleteComp: (id: number) => request<void>('DELETE', `/comps/${id}`),
  sales: () => request<Sale[]>('GET', '/sales'),
  sale: (id: number) => request<Sale>('GET', `/sales/${id}`),
  createSale: (b: SaleInput) => request<Sale>('POST', '/sales', b),
  updateSale: (id: number, b: SaleInput) => request<Sale>('PATCH', `/sales/${id}`, b),
  deleteSale: (id: number) => request<void>('DELETE', `/sales/${id}`),
};
