import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class DataVanceApi implements ICredentialType {
	name = 'dataVanceApi';

	displayName = 'DataVance API';

	icon: Icon = {
		light: 'file:../nodes/DataVance/datavance.svg',
		dark: 'file:../nodes/DataVance/datavance.dark.svg',
	};

	documentationUrl = 'https://datavance.com.au/docs/authentication';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			placeholder: 'dv_live_...',
			description:
				'Create a free account at datavance.com.au, turn on the APIs you want and copy your key from the dashboard. One key works for every DataVance API.',
		},
		{
			displayName:
				'The connection test calls ABN validation, so turn on DVTX (ABN & ACN Validation) in your dashboard first. It has a free plan and the test is not counted.',
			name: 'notice',
			type: 'notice',
			default: '',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials?.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://dvtx-api.datavance.com.au',
			url: '/v1/abn-validations',
			method: 'POST',
			body: { abn: '' },
		},
	};
}
