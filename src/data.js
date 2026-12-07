// Regulatory data transcribed from the Bangkok Comprehensive Plan (B.E. 2556 /
// 2013) ministerial regulation and the land-use summary table published with it.
// Condition codes: 1a road ROW >= 10 m, 1b >= 12 m, 1c >= 16 m, 1d >= 30 m,
// 2 within 500 m of a mass-transit station, 3 open-space/setback note,
// 4 other siting note, 6b BMA/NHA/COHI low-income housing, 8 size/count note,
// 9 per schedule, X prohibited, blank = not prohibited.

export const ZONES = {
  'ย.1': { th: 'ย.1', en: 'Low-density residential (suburb)', far: 1.0, osr: 40, hcap: 12 },
  'ย.2': { th: 'ย.2', en: 'Low-density residential (good environment)', far: 1.5, osr: 20, hcap: 12 },
  'ย.3': { th: 'ย.3', en: 'Low-density residential', far: 2.5, osr: 12.5 },
  'ย.4': { th: 'ย.4', en: 'Low-density residential, near transit', far: 3.0, osr: 10 },
  'ย.5': { th: 'ย.5', en: 'Medium-density residential', far: 4.0, osr: 7.5 },
  'ย.6': { th: 'ย.6', en: 'Medium-density residential', far: 4.5, osr: 6.5 },
  'ย.7': { th: 'ย.7', en: 'Medium-density residential, near transit', far: 5.0, osr: 6.0 },
  'ย.8': { th: 'ย.8', en: 'High-density residential', far: 6.0, osr: 5.0 },
  'ย.9': { th: 'ย.9', en: 'High-density residential, near transit', far: 7.0, osr: 4.5 },
  'ย.10': { th: 'ย.10', en: 'High-density residential, inner city', far: 8.0, osr: 4.0 },
  'พ.1': { th: 'พ.1', en: 'Commercial, suburban centre', far: 5.0, osr: 6.0 },
  'พ.2': { th: 'พ.2', en: 'Commercial, suburban community centre', far: 6.0, osr: 5.0 },
  'พ.3': { th: 'พ.3', en: 'Commercial, city centre', far: 7.0, osr: 4.5 },
  'พ.4': { th: 'พ.4', en: 'Commercial, secondary centre', far: 8.0, osr: 4.0 },
  'พ.5': { th: 'พ.5', en: 'Commercial, core / regional centre', far: 10.0, osr: 3.0 },
  'อ.1': { th: 'อ.1', en: 'Industry, light', far: 2.0, osr: 15 },
  'อ.2': { th: 'อ.2', en: 'Industry, general', far: 1.5, osr: 20 },
  'อ.3': { th: 'อ.3', en: 'Warehouse', far: 1.0, osr: 40 },
  'ก.1': { th: 'ก.1', en: 'Rural and agricultural conservation', far: 0.5, osr: 100, hcap: 12 },
  'ก.2': { th: 'ก.2', en: 'Rural and agricultural conservation', far: 1.0, osr: 40, hcap: 12 },
  'ก.3': { th: 'ก.3', en: 'Coastal rural and agricultural', far: 0.5, osr: 100, hcap: 12 },
  'ก.4': { th: 'ก.4', en: 'Rural and agricultural', far: 1.0, osr: 40, hcap: 12 },
  'ก.5': { th: 'ก.5', en: 'Rural community', far: 1.0, osr: 40, hcap: 12 },
  'ศ.1': { th: 'ศ.1', en: 'Cultural conservation', far: 3.0, osr: 10 },
  'ศ.2': { th: 'ศ.2', en: 'Cultural conservation, commercial', far: 4.0, osr: 7.5 },
};

// FAR bonus schemes: 2 = public open space, 3 = public parking. Any combination
// is capped at +20% of the base FAR.
export const FAR_BONUS = {
  'ย.1': [], 'ย.2': [], 'ย.3': [], 'ย.4': [3], 'ย.5': [3], 'ย.6': [3], 'ย.7': [3],
  'ย.8': [2], 'ย.9': [2, 3], 'ย.10': [2],
  'พ.1': [], 'พ.2': [2, 3], 'พ.3': [2, 3], 'พ.4': [2], 'พ.5': [2],
  'อ.1': [], 'อ.2': [], 'อ.3': [],
  'ก.1': [3], 'ก.2': [3], 'ก.3': [], 'ก.4': [], 'ก.5': [],
  'ศ.1': [], 'ศ.2': [],
};
export const FAR_BONUS_CAP = 20;

export const BUILDING_TYPES = {
  condo: {
    label: 'Condo',
    sub: 'อาคารอยู่อาศัยรวม · residential',
    floorHeight: 3.2,
    residential: true,
    perms: 'condo',
    plate: 'housing',
  },
  office: {
    label: 'Office',
    sub: 'สำนักงาน · commercial',
    floorHeight: 3.9,
    residential: false,
    perms: 'office',
    plate: 'commercial',
  },
  hotel: {
    label: 'Hotel',
    sub: 'โรงแรม · hotel',
    floorHeight: 3.3,
    residential: false,
    perms: 'hotel',
    plate: 'commercial',
  },
};

// GFA bands per type, mirroring the size classes in the plan's summary table.
// `cells` holds only non-blank entries: 'X' is prohibited, any other string is a
// condition code list, and a missing zone is permitted without conditions.
const NONE = {};

export const PERMISSIONS = {
  condo: [
    { label: '≤ 1,000 m²', max: 1000, cells: { 'ย.1': 'X', 'ย.2': '1c', 'ก.1': 'X', 'ก.2': 'X', 'ก.3': 'X', 'ก.4': 'X', 'ก.5': '4', 'อ.1': 'X', 'อ.2': 'X', 'อ.3': 'X' } },
    { label: '1,000–2,000 m²', max: 2000, cells: { 'ย.1': 'X', 'ย.2': 'X', 'ย.3': '1d,2', 'อ.3': 'X', 'ก.1': 'X', 'ก.2': 'X', 'ก.3': 'X', 'ก.4': 'X', 'ก.5': 'X', 'ศ.1': 'X', 'ศ.2': 'X' } },
    { label: '2,000–5,000 m²', max: 5000, cells: { 'ย.1': 'X', 'ย.2': 'X', 'ย.3': '1d,2', 'ย.4': '1a,2,6b', 'อ.1': 'X', 'อ.2': 'X', 'อ.3': 'X', 'ก.1': 'X', 'ก.2': 'X', 'ก.3': 'X', 'ก.4': 'X', 'ก.5': 'X', 'ศ.1': 'X', 'ศ.2': 'X' } },
    { label: '5,000–10,000 m²', max: 10000, cells: { 'ย.1': 'X', 'ย.2': 'X', 'ย.3': '1d,2', 'ย.4': '1a,2,6b', 'พ.1': 'X', 'พ.2': '1c,2', 'พ.3': '1c,2', 'อ.1': 'X', 'อ.2': 'X', 'อ.3': 'X', 'ก.1': 'X', 'ก.2': 'X', 'ก.3': 'X', 'ก.4': 'X', 'ก.5': 'X', 'ศ.1': 'X', 'ศ.2': 'X' } },
    { label: '> 10,000 m²', max: Infinity, cells: { 'ย.1': 'X', 'ย.2': 'X', 'ย.3': 'X', 'ย.4': '6b', 'ย.5': '1d,2,6b', 'ย.6': '1d,2,6b', 'ย.7': '1d,2', 'พ.1': 'X', 'พ.2': '1d,2', 'พ.3': '1d,2', 'อ.1': 'X', 'อ.2': 'X', 'อ.3': 'X', 'ก.1': 'X', 'ก.2': 'X', 'ก.3': 'X', 'ก.4': 'X', 'ก.5': 'X', 'ศ.1': 'X', 'ศ.2': 'X' } },
  ],
  office: [
    { label: '≤ 100 m²', max: 100, cells: NONE },
    { label: '100–300 m²', max: 300, cells: { 'ย.1': 'X', 'ย.2': '1c', 'ก.1': 'X', 'ก.2': '1c', 'ก.3': 'X', 'ก.4': 'X', 'ก.5': '1b' } },
    { label: '300–500 m²', max: 500, cells: { 'ย.1': 'X', 'ย.2': 'X', 'ย.3': '1c,2', 'ย.4': '1b,2', 'ย.5': '1b,2', 'อ.3': 'X', 'ก.1': 'X', 'ก.2': 'X', 'ก.3': 'X', 'ก.4': 'X', 'ก.5': 'X' } },
    { label: '500–1,000 m²', max: 1000, cells: { 'ย.1': 'X', 'ย.2': 'X', 'ย.3': 'X', 'ย.4': '1c,2', 'ย.5': '1b,2', 'อ.1': 'X', 'อ.2': 'X', 'อ.3': 'X', 'ก.1': 'X', 'ก.2': 'X', 'ก.3': 'X', 'ก.4': 'X', 'ก.5': 'X' } },
    { label: '1,000–2,000 m²', max: 2000, cells: { 'ย.1': 'X', 'ย.2': 'X', 'ย.3': 'X', 'ย.4': 'X', 'ย.5': 'X', 'ย.6': '1c,2', 'ย.7': '1c,2', 'ย.8': '1b,2', 'อ.1': 'X', 'อ.2': 'X', 'อ.3': 'X', 'ก.1': 'X', 'ก.2': 'X', 'ก.3': 'X', 'ก.4': 'X', 'ก.5': 'X', 'ศ.1': 'X' } },
    { label: '2,000–5,000 m²', max: 5000, cells: { 'ย.1': 'X', 'ย.2': 'X', 'ย.3': 'X', 'ย.4': 'X', 'ย.5': 'X', 'ย.6': '1d,2', 'ย.7': '1c,2', 'ย.8': '1c,2', 'อ.1': 'X', 'อ.2': 'X', 'อ.3': 'X', 'ก.1': 'X', 'ก.2': 'X', 'ก.3': 'X', 'ก.4': 'X', 'ก.5': 'X', 'ศ.1': 'X' } },
    { label: '5,000–10,000 m²', max: 10000, cells: { 'ย.1': 'X', 'ย.2': 'X', 'ย.3': 'X', 'ย.4': 'X', 'ย.5': 'X', 'ย.6': 'X', 'ย.7': '1c,2', 'ย.8': '1d,2', 'พ.1': '1c,2', 'พ.2': '1c,2', 'พ.3': '1c,2', 'อ.1': 'X', 'อ.2': 'X', 'อ.3': 'X', 'ก.1': 'X', 'ก.2': 'X', 'ก.3': 'X', 'ก.4': 'X', 'ก.5': 'X', 'ศ.1': 'X', 'ศ.2': '1c' } },
    { label: '> 10,000 m²', max: Infinity, cells: { 'ย.1': 'X', 'ย.2': 'X', 'ย.3': 'X', 'ย.4': 'X', 'ย.5': 'X', 'ย.6': 'X', 'ย.7': 'X', 'ย.8': 'X', 'ย.9': '1c,2', 'ย.10': '1b,2', 'พ.1': 'X', 'พ.2': '1d,2', 'พ.3': '1d,2', 'พ.4': '1c,2', 'พ.5': '1b,2', 'อ.1': 'X', 'อ.2': 'X', 'อ.3': 'X', 'ก.1': 'X', 'ก.2': 'X', 'ก.3': 'X', 'ก.4': 'X', 'ก.5': 'X', 'ศ.1': 'X', 'ศ.2': 'X' } },
  ],
  hotel: [
    { label: '≤ 50 rooms', max: 50, cells: { 'ย.1': 'X', 'ย.2': '1c', 'ย.3': '1c,2', 'ย.4': '1c,2', 'อ.1': 'X', 'อ.2': 'X', 'อ.3': 'X', 'ก.1': 'X', 'ก.2': 'X', 'ก.3': 'X', 'ก.4': 'X', 'ก.5': 'X' } },
    { label: '50–80 rooms', max: 80, cells: { 'ย.1': 'X', 'ย.2': '1d', 'ย.3': '1d,2', 'ย.4': '1d', 'ย.5': '1c,2', 'ย.6': '1c,2', 'ย.7': '1c,2', 'ย.8': '1c,2', 'อ.1': 'X', 'อ.2': 'X', 'อ.3': 'X', 'ก.1': 'X', 'ก.2': 'X', 'ก.3': 'X', 'ก.4': 'X', 'ก.5': 'X', 'ศ.1': 'X' } },
    { label: '> 80 rooms', max: Infinity, cells: { 'ย.1': 'X', 'ย.2': 'X', 'ย.3': 'X', 'ย.4': 'X', 'ย.5': '1d,2', 'ย.6': '1d,2', 'ย.7': '1c,2', 'ย.8': '1c,2', 'ย.9': '1b,2', 'ย.10': '1b,2', 'พ.1': '1c,2', 'พ.2': '1c,2', 'พ.3': '1c,2', 'พ.4': '1c,2', 'พ.5': '1b,2', 'อ.1': 'X', 'อ.2': 'X', 'อ.3': 'X', 'ก.1': 'X', 'ก.2': 'X', 'ก.3': 'X', 'ก.4': 'X', 'ก.5': 'X', 'ศ.1': 'X', 'ศ.2': 'X' } },
  ],
};

export const CONDITION_TEXT = {
  '1a': 'fronts a public road with a right-of-way of at least 10 m',
  '1b': 'fronts a public road with a right-of-way of at least 12 m',
  '1c': 'fronts a public road with a right-of-way of at least 16 m',
  '1d': 'fronts a public road with a right-of-way of at least 30 m',
  2: 'is within 500 m of a mass-transit station',
  3: 'meets the open-space / setback note in the plan',
  4: 'meets an additional siting note in the plan',
  '6b': 'is developed by BMA, NHA or CODI for low-income housing',
  8: 'meets the size / unit-count note in the plan',
  9: 'matches the schedule at the end of the regulation',
  X: 'is prohibited in this zone',
};

// Default right-of-way by OSM road class. OSM rarely carries `width` in
// Bangkok, so these are declared assumptions and are editable in the tool.
export const ROAD_WIDTH_DEFAULT = {
  motorway: 40,
  trunk: 40,
  primary: 30,
  secondary: 20,
  tertiary: 16,
  minor: 8,
  service: 6,
  unclassified: 8,
  residential: 8,
  living_street: 6,
  track: 4,
  path: 3,
};

export const ROAD_CLASS_ORDER = [
  'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor',
  'unclassified', 'residential', 'living_street', 'service', 'track', 'path',
];
