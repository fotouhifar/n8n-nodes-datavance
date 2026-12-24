// Drives the built node with a fake n8n context. Sends real requests WITHOUT a key:
// a correct address answers 401 invalid_api_key, a wrong one 404.
const path = require('path');
const root = process.argv[2] || path.join(__dirname, "..");
const { DataVance } = require(path.join(root, 'dist/nodes/DataVance/DataVance.node.js'));
const node = new DataVance();
const pdf = Buffer.from('%PDF-1.4 fake');
const cases = [
  ['businessNumber','validateAbn',{abn:'51 824 753 556',additionalFields:{businessName:'X',asOf:'2026-06-30'}}],
  ['businessNumber','validateAcn',{acn:'004 085 616',additionalFields:{abrLookup:false}}],
  ['businessNumber','search',{name:'Acme',filters:{state:'NSW',maxResults:3}}],
  ['invoice','fraud',{binaryPropertyName:'data',additionalFields:{context:'{"suppliers":[]}'}}],
  ['invoice','duplicate',{binaryPropertyName:'data',remember:false,additionalFields:{externalRef:'B-1'}}],
  ['invoice','poMatch',{binaryPropertyName:'data',po:{po_number:'PO-1',lines:[{sku:'A',quantity:1,unit_price:2}]},additionalFields:{taxBasis:'exclusive',tolerances:'{"price_pct":2}'}}],
  ['receipt','extract',{binaryPropertyName:'data',verifyAbn:true}],
  ['eInvoice','validate',{binaryPropertyName:'data'}],
  ['eInvoice','participant',{lookupBy:'abn',lookupValue:'51824753556'}],
];
(async () => {
  let bad = 0;
  for (const [resource, operation, params] of cases) {
    let sent;
    const ctx = {
      getInputData: () => [{ json: {}, binary: { data: {} } }],
      getNodeParameter: (n, i, d) => (n === 'resource' ? resource : n === 'operation' ? operation : n in params ? params[n] : d),
      getNode: () => ({ name: 'DataVance', type: 'x', typeVersion: 1 }),
      continueOnFail: () => false,
      helpers: {
        assertBinaryData: () => ({ fileName: 'in"voice.pdf', mimeType: 'application/pdf' }),
        getBinaryDataBuffer: async () => pdf,
        httpRequestWithAuthentication: async function (cred, o) {
          sent = o;
          const headers = { ...(o.headers || {}) };
          let body = o.body;
          if (body && !Buffer.isBuffer(body)) { body = JSON.stringify(body); headers['Content-Type'] = 'application/json'; }
          const url = new URL(o.url); for (const [k, v] of Object.entries(o.qs || {})) url.searchParams.set(k, String(v));
          const r = await fetch(url, { method: o.method, headers, body });
          const text = await r.text();
          if (!r.ok) { const e = new Error(`${r.status} ${text.slice(0, 90)}`); e.httpCode = String(r.status); throw e; }
          return text;
        },
      },
    };
    let outcome;
    try { const out = await node.execute.call(ctx); outcome = 'OK ' + JSON.stringify(out[0][0].json).slice(0, 80); }
    catch (e) { outcome = `${e.constructor.name}: ${String(e.description || e.message).slice(0, 110)}`; }
    // check the multipart body parses, with the fields we meant
    let fields = '';
    if (Buffer.isBuffer(sent.body)) {
      const fd = await new Request('http://x', { method: 'POST', headers: sent.headers, body: sent.body }).formData();
      fields = [...fd.entries()].map(([k, v]) => (typeof v === 'string' ? `${k}=${v.slice(0, 30)}` : `${k}=<file ${v.name} ${v.type} ${v.size}b>`)).join(' ; ');
      if (!fd.get('file') || fd.get('file').size !== pdf.length) bad++;
    } else fields = JSON.stringify(sent.body || sent.qs);
    const right = /401/.test(outcome) || /^OK/.test(outcome);
    if (!right) bad++;
    console.log(`${right ? 'pass' : 'FAIL'} ${resource}/${operation} -> ${sent.method} ${sent.url.replace('https://', '')}\n      sent: ${fields}\n      got:  ${outcome}`);
  }
  console.log(bad ? `\n${bad} PROBLEMS` : '\nall 9 actions reach a real address and send well-formed requests');
})();
