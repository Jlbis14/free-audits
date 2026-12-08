import type { AxeResult } from '../types';

export type AxeRunner = (browser: Fetcher, urls: string[]) => Promise<AxeResult[]>;

let runner: AxeRunner | null = null;

export const registerAxe = (fn: AxeRunner): void => {
  runner = fn;
};

export const getAxe = (): AxeRunner | null => runner;
