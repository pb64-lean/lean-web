export interface Profile {
  name: string;
  kind: string;
  cpuModel: string;
  cpuSlowdown: number;
  networkBitsPerSecond: number;
  roundTripMilliseconds: number;
  viewport: { width: number; height: number };
  startupRepetitions: number;
  interactionRepetitions: number;
  warmupInteractions: number;
  lifetimeCycles: number;
  lifetimeWarmupCycles: number;
}

export interface AssetManifest {
  assets: { path: string }[];
}
