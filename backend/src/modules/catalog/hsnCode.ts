import { MASTER_PRODUCT_CATALOG } from './masterProductCatalog.js';

function findMasterHsnCode(productName: string): string | undefined {
  const query = productName.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!query) return undefined;

  const matches = MASTER_PRODUCT_CATALOG.filter((product) => {
    const name = product.name.toLowerCase().replace(/[^a-z0-9]/g, '');
    return name === query || (query.length >= 12 && name.startsWith(query));
  });
  return new Set(matches.map((product) => product.hsnCode)).size === 1
    ? matches[0]?.hsnCode
    : undefined;
}

export function resolveSellerHsnCode(
  isGstRegistered: boolean,
  productName: string,
  submittedHsnCode?: string,
): string | undefined {
  if (!isGstRegistered) return undefined;
  return findMasterHsnCode(productName) || submittedHsnCode?.trim() || undefined;
}
