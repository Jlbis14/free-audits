// The full build registers a real browser renderer here. The paste build has none.

export type Renderer = (browser: Fetcher, urls: string[]) => Promise<{ url: string; html: string; status: number }[]>;

let renderer: Renderer | null = null;

export const registerRenderer = (fn: Renderer): void => {
  renderer = fn;
};

export const getRenderer = (): Renderer | null => renderer;
