/* Builds data/products.json and data/prices.json from the Coir On MRP CSV.
 * Run: node tools/build-data.js [csvPath]
 */
'use strict';

var fs = require('fs');
var path = require('path');

var ROOT = path.resolve(__dirname, '..');
var CSV_PATH = process.argv[2] || path.join(ROOT, 'data', 'coir_on_mrp.csv');

function parseCsv(text) {
  var rows = [];
  var row = [];
  var field = '';
  var quoted = false;
  for (var i = 0; i < text.length; i++) {
    var ch = text.charAt(i);
    if (quoted) {
      if (ch === '"') {
        if (text.charAt(i + 1) === '"') { field += '"'; i++; }
        else { quoted = false; }
      } else { field += ch; }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field); field = '';
    } else if (ch === '\n') {
      row.push(field); field = '';
      rows.push(row); row = [];
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function slugify(text) {
  return String(text || '').toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\+/g, ' plus ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function trim(value) {
  return String(value || '').replace(/^\s+|\s+$/g, '');
}

var csvText = fs.readFileSync(CSV_PATH, 'utf8').replace(/^\uFEFF/, '');
var table = parseCsv(csvText).filter(function (r) { return r.length > 1; });
var head = table.shift();
var col = {};
head.forEach(function (name, i) { col[trim(name.replace(/^\uFEFF/, ''))] = i; });

var byKey = {};
var order = [];
var droppedNoThickness = 0;
var superseded = 0;

table.forEach(function (r) {
  var brand = trim(r[col.brand]);
  var series = trim(r[col.series]);
  var category = trim(r[col.category]);
  var model = trim(r[col.model_name]);
  var variant = trim(r[col.variant]);
  var displayName = variant ? model + ' (' + variant + ')' : model;
  var thickness = parseFloat(r[col.thickness_inches]);

  var lengthIn = col.length_inches !== undefined
    ? Math.round(parseFloat(r[col.length_inches]))
    : Math.round(parseFloat(r[col.length_cm]) / 2.54);
  var breadthIn = col.breadth_inches !== undefined
    ? Math.round(parseFloat(r[col.breadth_inches]))
    : Math.round(parseFloat(r[col.breadth_cm]) / 2.54);

  var mrp = parseInt(r[col.mrp_inr], 10);
  if (!brand || !model || isNaN(mrp)) return;
  if (isNaN(thickness)) { droppedNoThickness++; return; }
  if (!(lengthIn > 0) || !(breadthIn > 0)) return;

  var pid = slugify(brand) + '-' + slugify(displayName);
  var key = pid + '|' + thickness + '|' + lengthIn + '|' + breadthIn;
  var record = {
    key: key,
    pid: pid,
    brand: brand,
    series: series,
    category: category,
    name: displayName,
    thickness: thickness,
    length: lengthIn,
    breadth: breadthIn,
    mrp: mrp,
    warranty: parseFloat(r[col.warranty_years]),
    sqftRate: col.sqft_rate_non_std !== undefined ? parseInt(r[col.sqft_rate_non_std], 10) : NaN,
    effectiveFrom: trim(r[col.effective_from])
  };

  if (byKey[key]) {
    superseded++;
  } else {
    order.push(key);
  }
  byKey[key] = record;
});

var records = order.map(function (k) { return byKey[k]; });

var productMap = {};
var productList = [];
records.forEach(function (r) {
  if (!productMap[r.pid]) {
    var imgPath = path.join(ROOT, 'images', r.pid + '.jpg');
    var highlights = [];
    if (r.category) highlights.push(r.category);
    if (!isNaN(r.sqftRate)) highlights.push('Non-std >78x72: Rs.' + r.sqftRate + '/sq.ft');
    productMap[r.pid] = {
      id: r.pid,
      brand: r.brand,
      name: r.name,
      series: r.series,
      category: r.category,
      warrantyYears: isNaN(r.warranty) ? null : r.warranty,
      description: r.category ? (r.category + ' mattress in the ' + r.series + '.') : '',
      features: [],
      highlights: highlights,
      image: fs.existsSync(imgPath) ? 'images/' + r.pid + '.jpg' : ''
    };
    productList.push(productMap[r.pid]);
  } else if (!isNaN(r.warranty)) {
    productMap[r.pid].warrantyYears = r.warranty;
  }
});

var SERIES_ORDER = { 'Cap Series': 1, 'Inter Series': 2, 'Economy Series': 3 };
productList.sort(function (a, b) {
  var sa = SERIES_ORDER[a.series] || 99;
  var sb = SERIES_ORDER[b.series] || 99;
  if (sa !== sb) return sa - sb;
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
});

var indexOfProduct = {};
productList.forEach(function (p, i) { indexOfProduct[p.id] = i; });

var prices = records.map(function (r) {
  return [indexOfProduct[r.pid], r.thickness, r.length, r.breadth, r.mrp];
}).sort(function (a, b) {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  if (a[2] !== b[2]) return a[2] - b[2];
  return a[3] - b[3];
});

var syncedAt = new Date().toISOString();
var effectiveDates = {};
var effectiveByBrand = {};
records.forEach(function (r) {
  if (!r.effectiveFrom) return;
  effectiveDates[r.effectiveFrom] = true;
  if (!effectiveByBrand[r.brand]) effectiveByBrand[r.brand] = r.effectiveFrom;
});

var productsFile = {
  syncedAt: syncedAt,
  source: path.basename(CSV_PATH),
  count: productList.length,
  products: productList
};
var pricesFile = {
  syncedAt: syncedAt,
  source: path.basename(CSV_PATH),
  effectiveFrom: Object.keys(effectiveDates).sort(),
  effectiveByBrand: effectiveByBrand,
  currency: 'INR',
  count: prices.length,
  supersededDuplicateRows: superseded,
  prices: prices
};

fs.writeFileSync(path.join(ROOT, 'data', 'products.json'), JSON.stringify(productsFile, null, 2) + '\n');
fs.writeFileSync(path.join(ROOT, 'data', 'prices.json'), JSON.stringify(pricesFile) + '\n');

var bySeries = {};
productList.forEach(function (p) { bySeries[p.series] = (bySeries[p.series] || 0) + 1; });
console.log('products:', productList.length, JSON.stringify(bySeries));
console.log('price records:', prices.length);
console.log('dropped (no thickness):', droppedNoThickness);
console.log('superseded duplicates:', superseded);
console.log('effective dates:', pricesFile.effectiveFrom.join(', '));
