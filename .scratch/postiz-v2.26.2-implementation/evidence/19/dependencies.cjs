const { realpathSync } = require('node:fs');
const manifest = require(process.cwd() + '/package.json');
for (const name of ['prisma','@prisma/client', ...Object.keys(manifest.dependencies).filter(name => name.startsWith('@azure/'))]) {
  console.log(name, realpathSync(require.resolve(name + '/package.json')));
}
const sdk = require('@azure/storage-blob');
for (const id of ['BlobServiceClient','BlockBlobClient','BlobSASPermissions']) {
  if (typeof sdk[id] !== 'function') throw Error(id);
  console.log(id, typeof sdk[id]);
}
console.log('PrismaClient', typeof require('@prisma/client').PrismaClient);
