export interface Product {
  barcode: string;
  name: string;
  brand?: string;
  imageUrl?: string;
  avgPrice?: number;
  bestPrice?: number;
  /** Offline fallback could not establish whether local offers exist. */
  localPriceUnavailable?: boolean;
  supermarket?: string;
  createdAt?: string;
}

export interface ScannedProduct extends Product {
  price?: number;
  supermarket?: string;
  quantity?: string | number;
  rawResponse?: any;
}
