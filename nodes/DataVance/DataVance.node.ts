import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

const CREDENTIAL = 'dataVanceApi';

// Each DataVance API has its own address; one key works for all of them.
const HOSTS = {
	abn: 'https://dvtx-api.datavance.com.au',
	fraud: 'https://fraud-screen-api.datavance.com.au',
	duplicate: 'https://duplicate-check-api.datavance.com.au',
	poMatch: 'https://po-match-api.datavance.com.au',
	receipt: 'https://dvex-api.datavance.com.au',
	eInvoice: 'https://dvei-api.datavance.com.au',
};

type FormPart =
	| { field: string; value: string }
	| { field: string; file: Buffer; fileName: string; mimeType: string };

/** A multipart/form-data body built by hand, so the package needs no dependency. */
function multipart(parts: FormPart[]): { body: Buffer; contentType: string } {
	const boundary = `----n8nDataVance${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
	const chunks: Buffer[] = [];
	for (const part of parts) {
		if ('file' in part) {
			const fileName = part.fileName.replace(/["\r\n]/g, '_');
			chunks.push(
				Buffer.from(
					`--${boundary}\r\nContent-Disposition: form-data; name="${part.field}"; filename="${fileName}"\r\n` +
						`Content-Type: ${part.mimeType}\r\n\r\n`,
				),
				part.file,
				Buffer.from('\r\n'),
			);
		} else {
			chunks.push(
				Buffer.from(
					`--${boundary}\r\nContent-Disposition: form-data; name="${part.field}"\r\n\r\n${part.value}\r\n`,
				),
			);
		}
	}
	chunks.push(Buffer.from(`--${boundary}--\r\n`));
	return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

/** JSON fields arrive as text or as an object, depending on how the user filled them in. */
function jsonText(value: unknown): string {
	return typeof value === 'string' ? value.trim() : JSON.stringify(value);
}

const show = (resource: string, operation: string[]) => ({
	show: { resource: [resource], operation },
});

const fileField = (resource: string, operation: string[], what: string): INodeProperties => ({
	displayName: 'Input Binary Field',
	name: 'binaryPropertyName',
	type: 'string',
	default: 'data',
	required: true,
	displayOptions: show(resource, operation),
	hint: `The name of the input field that holds ${what}`,
	description: 'One document per item',
});

const properties: INodeProperties[] = [
	{
		displayName: 'Resource',
		name: 'resource',
		type: 'options',
		noDataExpression: true,
		options: [
			{ name: 'Business Number', value: 'businessNumber' },
			{ name: 'E-Invoice', value: 'eInvoice' },
			{ name: 'Invoice', value: 'invoice' },
			{ name: 'Receipt', value: 'receipt' },
		],
		default: 'businessNumber',
	},

	// Operations
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['businessNumber'] } },
		options: [
			{
				name: 'Search by Name',
				value: 'search',
				action: 'Search for an ABN by business name',
				description: 'Find the ABN of a business from its name',
			},
			{
				name: 'Validate ABN',
				value: 'validateAbn',
				action: 'Validate an ABN',
				description:
					'Check an ABN against the Australian Business Register: status, GST registration, names',
			},
			{
				name: 'Validate ACN',
				value: 'validateAcn',
				action: 'Validate an ACN',
				description: 'Check an ACN, ARBN or ARSN and find the ABN linked to it',
			},
		],
		default: 'validateAbn',
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['invoice'] } },
		options: [
			{
				name: 'Check for Duplicate',
				value: 'duplicate',
				action: 'Check an invoice for duplicates',
				description: 'Find out whether you have already seen this invoice, before you pay it twice',
			},
			{
				name: 'Match to Purchase Order',
				value: 'poMatch',
				action: 'Match an invoice to a purchase order',
				description: 'Compare a supplier invoice with its purchase order, line by line',
			},
			{
				name: 'Screen for Fraud',
				value: 'fraud',
				action: 'Screen an invoice for fraud',
				description: 'Score a supplier invoice from 0 to 100 for payment risk, with the evidence',
			},
		],
		default: 'fraud',
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['receipt'] } },
		options: [
			{
				name: 'Extract',
				value: 'extract',
				action: 'Extract data from a receipt',
				description: 'Turn a receipt photo or PDF into merchant, ABN, date, GST and total',
			},
		],
		default: 'extract',
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['eInvoice'] } },
		options: [
			{
				name: 'Look Up Participant',
				value: 'participant',
				// eslint-disable-next-line n8n-nodes-base/node-param-operation-option-action-miscased
				action: 'Look up a Peppol participant',
				description: 'Find out whether a business can receive Peppol e-invoices',
			},
			{
				name: 'Validate',
				value: 'validate',
				// eslint-disable-next-line n8n-nodes-base/node-param-operation-option-action-miscased
				action: 'Validate an e-invoice',
				description: 'Check a UBL e-invoice against the Peppol PINT A-NZ rules',
			},
		],
		default: 'validate',
	},

	// ABN: validate ABN
	{
		displayName: 'ABN',
		name: 'abn',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. 51 824 753 556',
		displayOptions: show('businessNumber', ['validateAbn']),
		description: 'The 11-digit Australian Business Number. Spaces are fine.',
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show('businessNumber', ['validateAbn']),
		options: [
			{
				displayName: 'As Of Date',
				name: 'asOf',
				type: 'string',
				default: '',
				placeholder: 'e.g. 2026-06-30',
				description:
					'A date as YYYY-MM-DD, for example the invoice date: was the ABN active and registered for GST on that day?',
			},
			{
				displayName: 'Business Name',
				name: 'businessName',
				type: 'string',
				default: '',
				description:
					'The name the supplier gave you. It is compared with every name the register holds for the ABN.',
			},
		],
	},

	// ABN: validate ACN
	{
		displayName: 'ACN',
		name: 'acn',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. 004 085 616',
		displayOptions: show('businessNumber', ['validateAcn']),
		description: 'The 9-digit ASIC number: an ACN, ARBN or ARSN. Spaces are fine.',
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show('businessNumber', ['validateAcn']),
		options: [
			{
				displayName: 'Number Type',
				name: 'identifierType',
				type: 'options',
				options: [
					{ name: 'ACN', value: 'acn' },
					{ name: 'ARBN', value: 'arbn' },
					{ name: 'ARSN', value: 'arsn' },
				],
				default: 'acn',
				description: 'Which ASIC number this is',
			},
			{
				displayName: 'Register Lookup',
				name: 'abrLookup',
				type: 'boolean',
				default: true,
				description:
					'Whether to look the number up on the Australian Business Register for the linked ABN and entity. Off means a checksum check only.',
			},
		],
	},

	// ABN: search
	{
		displayName: 'Name',
		name: 'name',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. Acme Plumbing',
		displayOptions: show('businessNumber', ['search']),
		description: 'Business, entity or trading name to search for',
	},
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: show('businessNumber', ['search']),
		options: [
			{
				displayName: 'Active Only',
				name: 'activeOnly',
				type: 'boolean',
				default: true,
				description: 'Whether to return only ABNs that are currently active',
			},
			{
				displayName: 'Max Results',
				name: 'maxResults',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 10 },
				default: 5,
				description: 'How many candidates to return, from 1 to 10',
			},
			{
				displayName: 'Postcode',
				name: 'postcode',
				type: 'string',
				default: '',
				placeholder: 'e.g. 2000',
			},
			{
				displayName: 'State',
				name: 'state',
				type: 'options',
				options: [
					{ name: 'ACT', value: 'ACT' },
					{ name: 'NSW', value: 'NSW' },
					{ name: 'NT', value: 'NT' },
					{ name: 'QLD', value: 'QLD' },
					{ name: 'SA', value: 'SA' },
					{ name: 'TAS', value: 'TAS' },
					{ name: 'VIC', value: 'VIC' },
					{ name: 'WA', value: 'WA' },
				],
				default: 'NSW',
				description: 'Only results whose main business address is in this state',
			},
		],
	},

	// Files
	fileField(
		'invoice',
		['fraud', 'duplicate', 'poMatch'],
		'the supplier invoice (PDF, scan, photo or DOCX)',
	),
	fileField('receipt', ['extract'], 'the receipt (a phone photo is fine)'),
	fileField('eInvoice', ['validate'], 'the UBL 2.1 invoice or credit note XML'),

	// Invoice: fraud
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show('invoice', ['fraud']),
		options: [
			{
				displayName: 'Supplier Context',
				name: 'context',
				type: 'json',
				default: '{}',
				description:
					'What you already know about your suppliers, as JSON, so changed bank details can be detected. Used for this call only and never stored. Format: datavance.com.au/docs.',
			},
		],
	},

	// Invoice: duplicate
	{
		displayName: 'Remember This Invoice',
		name: 'remember',
		type: 'boolean',
		default: false,
		displayOptions: show('invoice', ['duplicate']),
		description:
			'Whether to store a fingerprint of this invoice so the next copy is caught. Off checks without storing anything.',
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show('invoice', ['duplicate']),
		options: [
			{
				displayName: 'Your Reference',
				name: 'externalRef',
				type: 'string',
				default: '',
				description:
					'A reference of your own, for example a bill ID. It comes back when a later copy is found.',
			},
		],
	},

	// Invoice: PO match
	{
		displayName: 'Purchase Order',
		name: 'po',
		type: 'json',
		default:
			'{\n  "po_number": "PO-1001",\n  "lines": [\n    { "sku": "A-100", "quantity": 10, "unit_price": 12.5 }\n  ]\n}',
		required: true,
		displayOptions: show('invoice', ['poMatch']),
		description: 'The purchase order as JSON: an optional po_number and 1 to 500 lines',
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show('invoice', ['poMatch']),
		options: [
			{
				displayName: 'Goods Received',
				name: 'receipts',
				type: 'json',
				default: '[]',
				description:
					'Goods received, as a JSON list of sku and quantity_received. Sending it turns the 2-way match into a 3-way match.',
			},
			{
				displayName: 'Tax Basis',
				name: 'taxBasis',
				type: 'options',
				options: [
					{
						name: 'Both Before GST',
						value: 'exclusive',
						description: 'Invoice and purchase order prices are both before GST',
					},
					{
						name: 'Invoice Includes GST',
						value: 'invoice_inclusive',
						description: 'Invoice prices include 10% GST',
					},
				],
				default: 'exclusive',
			},
			{
				displayName: 'Tolerances',
				name: 'tolerances',
				type: 'json',
				default: '{ "price_pct": 2 }',
				description:
					'Allowed differences as JSON: price_pct, price_abs, quantity_pct, amount_pct. Percentages are 0 to 100.',
			},
		],
	},

	// Receipt
	{
		displayName: 'Verify Merchant ABN',
		name: 'verifyAbn',
		type: 'boolean',
		default: true,
		displayOptions: show('receipt', ['extract']),
		description: "Whether to look the merchant's ABN up on the Australian Business Register",
	},

	// E-invoice: participant
	{
		displayName: 'Look Up By',
		name: 'lookupBy',
		type: 'options',
		options: [
			{ name: 'ABN (Australia)', value: 'abn' },
			{ name: 'NZBN (New Zealand)', value: 'nzbn' },
			{ name: 'Peppol Participant ID', value: 'participant_id' },
		],
		default: 'abn',
		displayOptions: show('eInvoice', ['participant']),
	},
	{
		displayName: 'Value',
		name: 'lookupValue',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. 51824753556',
		displayOptions: show('eInvoice', ['participant']),
		description: 'The ABN, NZBN or participant ID (for example 0151:51824753556)',
	},
];

export class DataVance implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'DataVance',
		name: 'dataVance',
		icon: { light: 'file:datavance.svg', dark: 'file:datavance.dark.svg' },
		group: ['transform'],
		version: [1],
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Check Australian ABNs, screen supplier invoices, read receipts and validate Peppol e-invoices',
		defaults: {
			name: 'DataVance',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [{ name: CREDENTIAL, required: true }],
		properties,
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const request: IHttpRequestOptions = { method: 'POST', url: '' };

				const upload = async (extra: FormPart[] = []) => {
					const field = this.getNodeParameter('binaryPropertyName', i) as string;
					const binary = this.helpers.assertBinaryData(i, field);
					const file = await this.helpers.getBinaryDataBuffer(i, field);
					const form = multipart([
						{
							field: 'file',
							file,
							fileName: binary.fileName ?? 'document',
							mimeType: binary.mimeType ?? 'application/octet-stream',
						},
						...extra,
					]);
					request.body = form.body;
					request.headers = { 'Content-Type': form.contentType };
				};

				if (resource === 'businessNumber' && operation === 'validateAbn') {
					const extra = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
					const body: IDataObject = { abn: this.getNodeParameter('abn', i) as string };
					if (extra.businessName) body.business_name = extra.businessName;
					if (extra.asOf) body.as_of = extra.asOf;
					request.url = `${HOSTS.abn}/v1/abn-validations`;
					request.body = body;
				} else if (resource === 'businessNumber' && operation === 'validateAcn') {
					const extra = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
					const body: IDataObject = { acn: this.getNodeParameter('acn', i) as string };
					if (extra.identifierType) body.identifier_type = extra.identifierType;
					if (extra.abrLookup !== undefined) body.abr_lookup = extra.abrLookup;
					request.url = `${HOSTS.abn}/v1/acn-validations`;
					request.body = body;
				} else if (resource === 'businessNumber' && operation === 'search') {
					const filters = this.getNodeParameter('filters', i, {}) as IDataObject;
					const body: IDataObject = { name: this.getNodeParameter('name', i) as string };
					if (filters.state) body.state = filters.state;
					if (filters.postcode) body.postcode = filters.postcode;
					if (filters.activeOnly !== undefined) body.active_only = filters.activeOnly;
					if (filters.maxResults !== undefined) body.max_results = filters.maxResults;
					request.url = `${HOSTS.abn}/v1/abn-searches`;
					request.body = body;
				} else if (resource === 'invoice' && operation === 'fraud') {
					const extra = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
					const parts: FormPart[] = [];
					if (extra.context !== undefined && jsonText(extra.context) !== '{}') {
						parts.push({ field: 'context', value: jsonText(extra.context) });
					}
					request.url = `${HOSTS.fraud}/v1/checks`;
					await upload(parts);
				} else if (resource === 'invoice' && operation === 'duplicate') {
					const extra = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
					const remember = this.getNodeParameter('remember', i, false) as boolean;
					const parts: FormPart[] = [{ field: 'remember', value: remember ? 'true' : 'false' }];
					if (extra.externalRef)
						parts.push({ field: 'external_ref', value: String(extra.externalRef) });
					request.url = `${HOSTS.duplicate}/v1/checks`;
					await upload(parts);
				} else if (resource === 'invoice' && operation === 'poMatch') {
					const extra = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
					const parts: FormPart[] = [
						{ field: 'po', value: jsonText(this.getNodeParameter('po', i)) },
					];
					if (extra.receipts !== undefined && jsonText(extra.receipts) !== '[]') {
						parts.push({ field: 'receipts', value: jsonText(extra.receipts) });
					}
					if (extra.tolerances !== undefined) {
						parts.push({ field: 'tolerances', value: jsonText(extra.tolerances) });
					}
					if (extra.taxBasis) parts.push({ field: 'tax_basis', value: String(extra.taxBasis) });
					request.url = `${HOSTS.poMatch}/v1/matches`;
					await upload(parts);
				} else if (resource === 'receipt' && operation === 'extract') {
					request.url = `${HOSTS.receipt}/v1/receipts`;
					request.qs = { verify_abn: this.getNodeParameter('verifyAbn', i, true) as boolean };
					await upload();
				} else if (resource === 'eInvoice' && operation === 'validate') {
					request.url = `${HOSTS.eInvoice}/v1/validations`;
					await upload();
				} else if (resource === 'eInvoice' && operation === 'participant') {
					request.method = 'GET';
					request.url = `${HOSTS.eInvoice}/v1/participants`;
					request.qs = {
						[this.getNodeParameter('lookupBy', i) as string]: this.getNodeParameter(
							'lookupValue',
							i,
						) as string,
					};
				} else {
					throw new NodeOperationError(
						this.getNode(),
						`The operation "${operation}" is not supported for "${resource}"`,
						{ itemIndex: i },
					);
				}

				let response: unknown;
				try {
					response = await this.helpers.httpRequestWithAuthentication.call(
						this,
						CREDENTIAL,
						request,
					);
				} catch (error) {
					throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
				}
				if (typeof response === 'string') {
					try {
						response = JSON.parse(response);
					} catch {
						response = { data: response };
					}
				}
				const result = (response ?? {}) as IDataObject;

				// DataVance answers a request that needs fixing with HTTP 200 and an `error` key.
				if (typeof result.error === 'string' && result.error) {
					throw new NodeOperationError(this.getNode(), result.error, {
						itemIndex: i,
						description: result.error_code ? `Error code: ${result.error_code}` : undefined,
					});
				}

				returnData.push({ json: result, pairedItem: { item: i } });
			} catch (error) {
				const failure =
					error instanceof NodeApiError || error instanceof NodeOperationError
						? error
						: new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
				if (this.continueOnFail()) {
					returnData.push({ json: { error: failure.message }, pairedItem: { item: i } });
					continue;
				}
				throw failure;
			}
		}

		return [returnData];
	}
}
