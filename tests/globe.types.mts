import { Globe } from 'saltkit-webgl/globe';
import type { GlobeCloudGap } from 'saltkit-webgl/globe';

const gap: GlobeCloudGap = { latitude: 50, longitude: 10, inner: 12 };
const globe = new Globe({ cloudAlbedo: .92, cloudGap: gap });
globe.setCloudGap({ ...gap, amount: .5 }).setCloudGap(null);
const amount: number = globe.cloudGapAmount;
globe.cloudGapAmount = amount;
// @ts-expect-error A gap needs a place.
globe.setCloudGap({ inner: 10 });
