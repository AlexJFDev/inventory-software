import type { Item, ItemInput, ItemKind, ItemStatus, ItemType } from './api/client';
import { toCents, toDollars } from './money';
import { fromForm, toForm, type SpecForm } from './specs';

/** Form state for one item. Everything is a string so inputs bind directly; see toItemInput for the conversion. */
export interface ItemForm {
  kind: ItemKind;
  manufacturer: string;
  model: string;
  serial: string;
  description: string;
  details: string;
  condition: string;
  quantity: string;
  location: string;
  est: string; // dollars, per unit
  status: ItemStatus;
  basis: string; // dollars, total (only for items outside a purchase)
  specs: SpecForm;
}

export function newItemForm(item?: Item | null, type?: ItemType): ItemForm {
  return {
    kind: (item?.kind ?? 'other') as ItemKind,
    manufacturer: item?.manufacturer ?? '',
    model: item?.model ?? '',
    serial: item?.serial_number ?? '',
    description: item?.description ?? '',
    details: item?.details ?? '',
    condition: item?.condition ?? '',
    quantity: String(item?.quantity ?? 1),
    location: item?.location ?? '',
    est: toDollars(item?.est_value_cents),
    status: (item?.status ?? 'held') as ItemStatus,
    basis: toDollars(item?.cost_basis_cents ?? 0),
    specs: toForm(type, item?.specs),
  };
}

/** True if the user typed anything identifying; used to skip untouched blank rows. */
export const hasContent = (f: ItemForm): boolean => !!(f.description.trim() || f.manufacturer.trim() || f.model.trim());

/** Everything except status and basis, which only some callers set. Throws a readable Error on bad input. */
export function toItemInput(f: ItemForm, type: ItemType | undefined): ItemInput {
  const quantity = Number(f.quantity);
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Quantity must be a whole number, 1 or more');
  const label = f.description.trim() || [f.manufacturer, f.model].filter(Boolean).join(' ') || 'item';
  if (f.serial.trim() && quantity > 1) throw new Error(`"${label}": a serial number identifies one unit, so quantity must be 1`);
  return {
    kind: f.kind,
    manufacturer: f.manufacturer,
    model: f.model,
    serial_number: f.serial,
    description: f.description,
    details: f.details,
    condition: f.condition,
    location: f.location,
    quantity,
    est_value_cents: toCents(f.est) ?? null,
    specs: fromForm(type, f.specs),
  };
}
