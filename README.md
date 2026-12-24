# n8n-nodes-datavance

Check Australian suppliers and their paperwork inside your [n8n](https://n8n.io) workflows, with [DataVance](https://datavance.com.au).

| You want to | Use |
|---|---|
| Check an ABN or ACN before you pay a supplier | **Business Number → Validate ABN / Validate ACN** |
| Find a business's ABN from its name | **Business Number → Search by Name** |
| Score a supplier invoice for payment risk | **Invoice → Screen for Fraud** |
| Catch an invoice you have already seen | **Invoice → Check for Duplicate** |
| Compare an invoice with its purchase order | **Invoice → Match to Purchase Order** |
| Turn a receipt photo into data | **Receipt → Extract** |
| Check a Peppol e-invoice before sending it | **E-Invoice → Validate** |
| See whether a business can receive e-invoices | **E-Invoice → Look Up Participant** |

## Start in three steps

1. Create a free account at [datavance.com.au](https://datavance.com.au) (no card needed), turn on the APIs you want and copy your key.
2. In n8n: **Settings → Community Nodes → Install**, enter `n8n-nodes-datavance`.
3. Add a **DataVance** node, create the **DataVance API** credential and paste your key.

One key works for every action. The credential's connection test uses ABN validation, so turn on *DVTX (ABN & ACN Validation)* in your dashboard first; it has a free plan.

## Example

`Gmail Trigger (invoice attached)` → `DataVance: Screen for Fraud` → `IF risk is high` → `Slack: ask the owner`

File actions read one document per item from a binary field (`data` by default): PDF, scan, photo or DOCX for invoices and receipts, UBL 2.1 XML for e-invoices. Sample files to try: [datavance.com.au/samples](https://datavance.com.au/samples).

To see every action at once, import [`examples/all-actions.json`](examples/all-actions.json) (**Workflows → Import from File**), pick your credential on the DataVance nodes and run it. It uses the public sample files.

## Good to know

- When a request needs fixing (for example an unreadable file), the node fails with DataVance's message. Turn on **Continue On Fail** to get the message as data instead.
- **Check for Duplicate** stores nothing unless you turn on *Remember This Invoice*.
- Where your data goes, and for how long: [datavance.com.au/legal/privacy](https://datavance.com.au/legal/privacy).
- Every field of every answer: [datavance.com.au/docs](https://datavance.com.au/docs). Help: support@datavance.com.au.

## Development

```
npm install --ignore-scripts
npm run lint
npm run build
node scripts/smoke.js   # sends each action without a key: every address must answer 401, never 404
```

[MIT](LICENSE.md)
