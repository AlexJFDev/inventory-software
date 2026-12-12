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
export type Sale = components['schemas']['Sale'];
export type SaleInput = components['schemas']['SaleInput'];
export type Summary = components['schemas']['Summary'];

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
  purchases: () => request<Purchase[]>('GET', '/purchases'),
  purchase: (id: number) => request<PurchaseDetail>('GET', `/purchases/${id}`),
  createPurchase: (b: PurchaseInput) => request<PurchaseDetail>('POST', '/purchases', b),
  updatePurchase: (id: number, b: PurchaseInput) => request<PurchaseDetail>('PATCH', `/purchases/${id}`, b),
  deletePurchase: (id: number) => request<void>('DELETE', `/purchases/${id}`),
  sales: () => request<Sale[]>('GET', '/sales'),
  sale: (id: number) => request<Sale>('GET', `/sales/${id}`),
  createSale: (b: SaleInput) => request<Sale>('POST', '/sales', b),
  updateSale: (id: number, b: SaleInput) => request<Sale>('PATCH', `/sales/${id}`, b),
  deleteSale: (id: number) => request<void>('DELETE', `/sales/${id}`),
};
