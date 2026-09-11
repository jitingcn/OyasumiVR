//
// This file contains constants that are set at build time.
// Do not modify this file manually.
//

export type BuildFlavour = 'DEV' | 'STANDALONE' | 'STEAM';
export const FLAVOUR: BuildFlavour = 'STANDALONE';
export const BUILD_ID = 'd4ab5c80';
// This fork is distributed through manual downloads, not an updater feed.
export const AUTOMATIC_UPDATES_ENABLED = false;
