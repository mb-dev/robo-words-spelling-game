/** True only in the standalone app build (`pnpm run build:app`): no server of its own, no robot, and no network unless a grown-up pairs it (pairing.ts). Vite replaces __APP__; under tsx it is undefined, so false. */
declare const __APP__: boolean | undefined;
export const APP: boolean = typeof __APP__ !== 'undefined' && __APP__;
