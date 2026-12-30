import { BlobServiceClient } from '@azure/storage-blob';

function setting(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Azure storage requires ${name}`);
  return value;
}

export function azureContainer() {
  const base = process.env.AZURE_BASEPATH?.trim().replace(/^\/+|\/+$/g, '');
  if (base && !base.split('/').every((part) => /^[\w-]+$/.test(part))) {
    throw new Error('Invalid AZURE_BASEPATH');
  }
  const name = setting('AZURE_CONTAINER');
  const container = BlobServiceClient.fromConnectionString(
    setting('AZURE_CONNECTIONURL')
  ).getContainerClient(name);
  const endpoint = new URL(container.url);
  if (endpoint.protocol !== 'https:') {
    throw new Error('Azure Blob storage requires an HTTPS endpoint');
  }

  // FBR pins the public-cloud endpoint. Standalone installs can still use
  // custom HTTPS endpoints without selecting an expected Azure account.
  const account = process.env.AZURE_EXPECTED_ACCOUNT?.trim();
  if (
    account &&
    endpoint.origin !== `https://${account}.blob.core.windows.net`
  ) {
    throw new Error('Unexpected Azure storage account');
  }
  if (account && endpoint.pathname !== '/' + name) {
    throw new Error('Unexpected Azure storage container');
  }
  return { container, keyPrefix: base ? base + '/' : '' };
}
