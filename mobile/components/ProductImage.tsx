import React, { useEffect, useState } from 'react';
import { Image, ImageStyle, StyleProp } from 'react-native';
import { subscribePhotoPublished } from '@/utils/photoEvents';

type Props = { testID?: string; uri?: string | null; barcode?: string; resolveMissing?: boolean; style: StyleProp<ImageStyle>; fallback: React.ReactElement };

/** Keep a common renderer and retry transient failures; a refreshed URL resets the failure. */
function ImageAttempt({ testID, uri, barcode, resolveMissing, style, fallback }: Props) {
  const [source, setSource] = useState(uri);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (source || !resolveMissing || !barcode) return;
    let active = true;
    void import('@/utils/storage').then(m => m.getProductByBarcode(barcode, true)).then(p => {
      if (active && p?.imageUrl) setSource(p.imageUrl);
    }).catch(() => {});
    return () => { active = false; };
  }, [source, resolveMissing, barcode]);
  useEffect(() => subscribePhotoPublished((code, url) => {
    if (barcode === code) { setSource(url); setFailed(false); setAttempt(0); }
  }), [barcode]);
  useEffect(() => {
    if (!failed || attempt > 0 || !source) return;
    let disposed = false;
    const timer = setTimeout(async () => {
      let next = source;
      if (barcode) {
        try {
          const { getProductByBarcode } = await import('@/utils/storage');
          const product = await getProductByBarcode(barcode, true);
          if (product?.imageUrl) next = product.imageUrl;
        } catch { /* Retry the original URI once. */ }
      }
      if (!disposed) { setSource(next); setAttempt(1); setFailed(false); }
    }, 3000);
    return () => { disposed = true; clearTimeout(timer); };
  }, [failed, attempt, source, barcode]);
  return source && !failed
    ? <Image testID={testID} key={source + ':' + attempt} source={{ uri: source }} style={style} resizeMode="contain" onError={() => setFailed(true)} />
    : fallback;
}

export function ProductImage(props: Props) {
  return <ImageAttempt key={(props.barcode || '') + ':' + (props.uri || '')} {...props} />;
}
