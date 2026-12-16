export interface LanguageRuntimeConfig {
  languageId: string;
  displayName: string;
  version: string;
  dockerImage: string;
  compileCmd: string | null;
  runCmd: string;
  cpuLimit: number;
  memoryMb: number;
  timeoutMs: number;
  enabled: boolean;
  starterTemplate: string;
}

export type LanguageRuntimeRegistry = Record<string, LanguageRuntimeConfig>;
