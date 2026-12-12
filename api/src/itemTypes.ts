/**
 * The catalog of item types and their type-specific fields. This is the single source of truth:
 * the API validates `items.specs` against it and serves it at GET /item-types, and the web app
 * builds its forms from that response. To add a type or a field, edit only this file (and the
 * ItemKind enum in openapi.yaml; a test keeps the two in step).
 *
 * Fields are meant to be what you'd match on when comparing prices: keep them factual and
 * comparable (capacity, speed, socket...), not free prose. Anything else goes in the item's notes.
 */
import { badRequest } from './errors.ts';

export type FieldType = 'text' | 'number' | 'select' | 'boolean';
export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  options?: string[]; // for 'select'
  unit?: string; // display hint for 'number'
}
export interface ItemTypeDef {
  kind: string;
  label: string;
  fields: FieldDef[];
}

const text = (key: string, label: string): FieldDef => ({ key, label, type: 'text' });
const num = (key: string, label: string, unit?: string): FieldDef => ({ key, label, type: 'number', ...(unit ? { unit } : {}) });
const sel = (key: string, label: string, options: string[]): FieldDef => ({ key, label, type: 'select', options });
const bool = (key: string, label: string): FieldDef => ({ key, label, type: 'boolean' });

const FORM_FACTORS = ['ATX', 'Micro-ATX', 'Mini-ITX', 'E-ATX', 'SSI-EEB', 'Proprietary', 'Other'];

export const ITEM_TYPES: ItemTypeDef[] = [
  { kind: 'cpu', label: 'CPU', fields: [
    text('socket', 'Socket'), num('cores', 'Cores'), num('threads', 'Threads'),
    num('base_clock_ghz', 'Base clock', 'GHz'), num('boost_clock_ghz', 'Boost clock', 'GHz'),
    num('tdp_w', 'TDP', 'W'), bool('integrated_graphics', 'Integrated graphics'),
  ] },
  { kind: 'gpu', label: 'GPU', fields: [
    text('chipset', 'Chipset'), num('vram_gb', 'VRAM', 'GB'),
    sel('memory_type', 'Memory type', ['GDDR3', 'GDDR5', 'GDDR5X', 'GDDR6', 'GDDR6X', 'HBM', 'HBM2', 'Other']),
    text('bus_interface', 'Bus interface'), num('tdp_w', 'TDP', 'W'), text('power_connectors', 'Power connectors'),
  ] },
  { kind: 'memory', label: 'Memory (RAM)', fields: [
    sel('memory_type', 'Type', ['DDR', 'DDR2', 'DDR3', 'DDR3L', 'DDR4', 'DDR5', 'Other']),
    num('capacity_gb', 'Capacity per module', 'GB'), num('speed_mhz', 'Speed', 'MHz'),
    sel('form_factor', 'Form factor', ['DIMM', 'SO-DIMM', 'Other']),
    bool('ecc', 'ECC'), sel('buffering', 'Buffering', ['Unbuffered', 'Registered', 'Load-reduced', 'Fully buffered']),
  ] },
  { kind: 'storage', label: 'Storage', fields: [
    sel('media', 'Media', ['SSD', 'HDD', 'SSHD', 'Other']),
    sel('interface', 'Interface', ['SATA', 'NVMe', 'SAS', 'IDE/PATA', 'USB', 'Other']),
    sel('form_factor', 'Form factor', ['2.5"', '3.5"', 'M.2 2280', 'M.2 2242', 'M.2 other', 'U.2', 'Add-in card', 'Other']),
    num('capacity_gb', 'Capacity', 'GB'), num('rpm', 'Speed (HDD)', 'RPM'),
  ] },
  { kind: 'motherboard', label: 'Motherboard', fields: [
    text('socket', 'Socket'), text('chipset', 'Chipset'), sel('form_factor', 'Form factor', FORM_FACTORS),
    sel('memory_type', 'Memory type', ['DDR3', 'DDR4', 'DDR5', 'Other']), num('memory_slots', 'Memory slots'),
    bool('wifi', 'Wi-Fi'),
  ] },
  { kind: 'psu', label: 'Power supply', fields: [
    num('wattage', 'Wattage', 'W'),
    sel('efficiency', '80 PLUS rating', ['None', 'White', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Titanium']),
    sel('modularity', 'Modularity', ['Non-modular', 'Semi-modular', 'Fully modular']),
    sel('form_factor', 'Form factor', ['ATX', 'SFX', 'SFX-L', 'TFX', 'Server/redundant', 'Other']),
  ] },
  { kind: 'case', label: 'Case', fields: [
    sel('form_factor', 'Largest board supported', FORM_FACTORS), text('color', 'Color'),
    sel('side_panel', 'Side panel', ['Solid', 'Tempered glass', 'Mesh', 'Acrylic', 'None']),
  ] },
  { kind: 'cooler', label: 'CPU cooler', fields: [
    sel('cooler_type', 'Type', ['Air', 'AIO liquid', 'Custom loop', 'Passive']),
    text('socket_support', 'Sockets supported'), num('size_mm', 'Fan / radiator size', 'mm'),
  ] },
  { kind: 'fan', label: 'Case fan', fields: [
    num('size_mm', 'Size', 'mm'), sel('connector', 'Connector', ['3-pin', '4-pin PWM', 'Molex', 'USB', 'Other']),
    bool('rgb', 'RGB'),
  ] },
  { kind: 'network', label: 'Network card', fields: [
    sel('network_type', 'Type', ['Ethernet', 'Wi-Fi', 'Fiber/SFP', 'Other']), text('speed', 'Speed'),
    sel('interface', 'Interface', ['PCIe', 'M.2', 'USB', 'OCP/mezzanine', 'Other']), num('ports', 'Ports'),
  ] },
  { kind: 'controller', label: 'Storage controller', fields: [
    sel('controller_type', 'Type', ['HBA', 'RAID', 'Boot controller', 'Other']),
    sel('interface', 'Drive interface', ['SATA', 'SAS', 'NVMe', 'Other']), num('ports', 'Ports'), num('cache_mb', 'Cache', 'MB'),
  ] },
  { kind: 'system', label: 'Complete system', fields: [
    sel('system_type', 'Type', ['Desktop', 'Laptop', 'Server', 'All-in-one', 'Mini PC', 'Other']),
    text('cpu_summary', 'CPU'), num('memory_gb', 'Memory', 'GB'), text('storage_summary', 'Storage'), text('gpu_summary', 'GPU'),
  ] },
  // For things that don't fit above. `item_type` is a free label so they can still be grouped.
  { kind: 'other', label: 'Other', fields: [text('item_type', 'What is it?')] },
];

export const KINDS = ITEM_TYPES.map((t) => t.kind);
export const typeDef = (kind: string): ItemTypeDef | undefined => ITEM_TYPES.find((t) => t.kind === kind);

export type SpecValue = string | number | boolean;
export type Specs = Record<string, SpecValue>;

/** Validate and clean a specs object for a kind. Unknown keys, wrong types and bad options are 400s; blanks are dropped. */
export function validateSpecs(kind: string, raw: unknown): Specs {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw badRequest('specs must be an object');
  const def = typeDef(kind);
  if (!def) throw badRequest(`unknown kind ${kind}`);
  const out: Specs = {};
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    const f = def.fields.find((x) => x.key === key);
    if (!f) throw badRequest(`"${key}" is not a field of type ${kind}`);
    if (v === null || v === undefined || v === '') continue;
    switch (f.type) {
      case 'text': {
        if (typeof v !== 'string') throw badRequest(`${key} must be text`);
        const s = v.trim();
        if (s.length > 200) throw badRequest(`${key} is too long`);
        if (s) out[key] = s;
        break;
      }
      case 'number':
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1e9) throw badRequest(`${key} must be a non-negative number`);
        out[key] = v;
        break;
      case 'boolean':
        if (typeof v !== 'boolean') throw badRequest(`${key} must be true or false`);
        out[key] = v;
        break;
      case 'select':
        if (typeof v !== 'string' || !f.options!.includes(v)) throw badRequest(`${key} must be one of: ${f.options!.join(', ')}`);
        out[key] = v;
        break;
    }
  }
  return out;
}

/** Map older free-text kinds (from earlier versions / the sheet import) onto the catalog. */
const LEGACY: Record<string, string> = {
  ram: 'memory', dimm: 'memory', ssd: 'storage', hdd: 'storage', nvme: 'storage', drive: 'storage',
  server: 'system', laptop: 'system', desktop: 'system', pc: 'system', prebuilt: 'system',
  'power supply': 'psu', mobo: 'motherboard', board: 'motherboard', nic: 'network', hba: 'controller', raid: 'controller',
};
export function normalizeKind(k: string): string {
  const s = (k ?? '').trim().toLowerCase();
  if (KINDS.includes(s)) return s;
  return LEGACY[s] ?? 'other';
}
