import React, { useState } from 'react';
import { Image, ImageStyle, StyleProp } from 'react-native';

type Props = { uri?: string | null; style: StyleProp<ImageStyle>; fallback: React.ReactElement };

function ImageAttempt({ uri, style, fallback }: Props) {
  const [failed, setFailed] = useState(false);
  return uri && !failed
    ? <Image source={{ uri }} style={style} onError={() => setFailed(true)} />
    : fallback;
}

/** Preserve the existing placeholder if the network image cannot load. */
export function ProductImage(props: Props) {
  return <ImageAttempt key={props.uri || ''} {...props} />;
}
